import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const env = JSON.parse(readFileSync(process.env.ST_HOST_ENV, 'utf8'));

async function navigate(page, reload = false) {
  const ready = page.waitForEvent('console', { predicate: message => message.text() === 'Event emitted: app_ready', timeout: 45000 });
  if (reload) await page.reload({ waitUntil: 'domcontentloaded' });
  else await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect.poll(async () => {
    const onboarding = page.locator('dialog[open]').filter({ has: page.locator('.onboarding') });
    if (await onboarding.isVisible()) await onboarding.locator('.popup-button-ok').click();
    return page.evaluate(async () => (await import('/script.js')).settingsReady);
  }, { timeout: 45000 }).toBe(true);
  await ready;
  await page.locator('.so-phone-fab').waitFor({ state: 'attached' });
}

async function openApp(page, id) {
  if (await page.locator('#sprite-overlay-root').isVisible()) await page.locator('.sprite-overlay-close').click();
  if (!await page.locator('.so-phone-shell').isVisible()) await page.locator('.so-phone-fab').click();
  await page.locator('.so-phone-homebtn').click();
  await page.locator(`.so-phone-app-icon[data-app-id="${id}"]`).click();
}

async function openChat(page, name, chat) {
  await page.evaluate(async ({ name, chat }) => {
    const ctx = window.SillyTavern.getContext();
    const id = ctx.characters.findIndex(character => character.name === name);
    if (id < 0) throw new Error(`Synthetic character missing: ${name}`);
    if (Number(ctx.characterId) !== id) await (await import('/script.js')).selectCharacterById(id, { switchMenu: false });
    await window.SillyTavern.getContext().openCharacterChat(chat);
  }, { name, chat });
  await expect.poll(() => page.evaluate(() => window.SillyTavern.getContext().chatId)).toBe(chat);
}

async function saved(page, action, endpoint) {
  const response = page.waitForResponse(response => new URL(response.url()).pathname === endpoint && response.ok());
  await action();
  await response;
}

test('review fixes: first API secret connects and deleted newvar survives host reload', async ({ page }, info) => {
  const name = `Review Fixes ${info.project.name}`, chat = `Review-${info.project.name}`;
  const errors = [], warnings = [];
  let writes = 0, statusRequests = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (['warning', 'error'].includes(message.type()) && message.text().includes('[st-stage')) warnings.push(message.text());
  });
  await page.addInitScript(() => { if (location.protocol === 'http:') localStorage.setItem('language', 'zh-cn'); });
  // The real host handles secrets and connection state. Only upstream model discovery is controlled.
  await page.route('**/api/backends/chat-completions/status', route => {
    if (route.request().postDataJSON()?.chat_completion_source === 'openai') statusRequests++;
    return route.fulfill({ json: { data: [{ id: 'gpt-4o-mini', object: 'model' }] } });
  });
  await navigate(page);
  const headers = await page.evaluate(async name => {
    const ctx = window.SillyTavern.getContext();
    const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ ch_name: name, first_mes: 'Synthetic review greeting.' }) });
    if (!response.ok) throw new Error('Synthetic character creation failed');
    await (await import('/script.js')).saveSettings();
    return ctx.getRequestHeaders();
  }, name);
  // Seed the disposable account with the page unloaded. Mutating extensionSettings
  // in a running extension races its own settings copy and delayed phone saves.
  await page.goto('about:blank');
  const stored = await page.request.post('/api/settings/get', { headers, data: {} });
  expect(stored.ok()).toBe(true);
  const account = JSON.parse((await stored.json()).settings);
  const settings = account.extension_settings.sprite_overlay;
  settings.showPhone = true;
  settings.phone = { x: 8, y: 8, open: false };
  // This fixture exercises connection setup, not background story generation with the fake key.
  settings.apps.theater = { autoGenerate: false };
  settings.apps.api = { profiles: [{ version: 2, id: 'review-openai', name: 'Review OpenAI', mainApi: 'openai', source: 'openai', model: 'gpt-4o-mini', url: '', key: 'synthetic-review-key', secretId: '', secretMode: 'stored', settings: {} }] };
  settings.apps.newvar = { enabled: true, format: 'json_patch', schema: { id: 'review', name: 'Review', version: 1, variables: [{ key: '体力', type: 'number', default: 50, description: '' }] } };
  Object.assign(account.oai_settings, { chat_completion_source: 'custom', custom_url: env.modelUrl, reverse_proxy: '', bypass_status_check: false });
  const seeded = await page.request.post('/api/settings/save', { headers, data: account });
  expect(seeded.ok()).toBe(true);
  const diskApps = JSON.parse(readFileSync(path.join(env.data, 'default-user/settings.json'), 'utf8')).extension_settings.sprite_overlay.apps;
  expect(diskApps.api.profiles[0].id).toBe('review-openai');
  expect(diskApps.newvar).toEqual(settings.apps.newvar);
  await navigate(page);

  // The two viewport projects share only the disposable fixture account; reset its synthetic slot.
  await page.evaluate(async () => {
    const secrets = await import('/scripts/secrets.js');
    for (const slot of secrets.secret_state.api_key_openai ?? []) await secrets.deleteSecret('api_key_openai', slot.id);
    await secrets.readSecretState();
  });
  expect(await page.evaluate(async () => ((await import('/scripts/secrets.js')).secret_state.api_key_openai ?? []).length)).toBe(0);
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/secrets/write') writes++;
  });
  await openApp(page, 'api');
  await page.locator('[data-api-focus="legacy"]').click();
  statusRequests = 0;
  await page.locator('[data-api-legacy] .stapi-row').filter({ hasText: 'Review OpenAI' }).click();
  await expect(page.locator('[data-native-profiles] [role="status"]')).toContainText('已切到「Review OpenAI」');
  expect(writes).toBe(1);
  expect(statusRequests).toBeGreaterThan(0);
  const slots = await page.evaluate(async () => (await import('/scripts/secrets.js')).secret_state.api_key_openai.map(slot => ({ active: slot.active })));
  expect(slots).toEqual([{ active: true }]);
  await expect(page.locator('#api_key_openai')).toHaveValue('');

  await openChat(page, name, chat);
  await openApp(page, 'newvar');
  const leaf = page.locator('[data-variable-focus="leaf:体力"]');
  await expect(leaf).toContainText('50');
  await leaf.click();
  await page.locator('.vm-edit-input').fill('75');
  await saved(page, () => page.locator('[data-variable-focus="save:体力"]').click(), '/api/chats/save');
  await expect(leaf).toContainText('75');
  page.once('dialog', dialog => dialog.accept());
  await saved(page, () => page.locator('[data-variable-focus="delete:体力"]').click(), '/api/chats/save');
  await expect(leaf).toHaveCount(0);
  await navigate(page, true);
  await openChat(page, name, chat);
  await openApp(page, 'newvar');
  await expect(leaf).toHaveCount(0);
  const snapshot = await page.evaluate(() => window.SillyTavern.getContext().chat.at(-1).extra.st_stage_newvar);
  expect(snapshot.stat_data).not.toHaveProperty('体力');
  expect(snapshot.initialized_paths).toContain('体力');
  expect(errors).toEqual([]);
  expect(warnings).toEqual([]);
  await page.screenshot({ path: path.join(env.output, `${info.project.name}-review-fixes.png`) });
  writeFileSync(path.join(env.output, `${info.project.name}-review-fixes.json`), JSON.stringify({ writes, statusRequests, slots, snapshot, errors, warnings }, null, 2));
});
