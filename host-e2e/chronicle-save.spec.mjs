import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const env = JSON.parse(readFileSync(process.env.ST_HOST_ENV, 'utf8'));
const key = 'st_stage_chronicle';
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
async function openChronicle(page) {
  if (await page.locator('#sprite-overlay-root').isVisible()) await page.locator('.sprite-overlay-close').click();
  if (!await page.locator('.so-phone-shell').isVisible()) await page.locator('.so-phone-fab').click();
  await page.locator('.so-phone-homebtn').click();
  await page.locator('.so-phone-app-icon[data-app-id="chronicle"]').click();
}
async function openChat(page, name, file) {
  await page.evaluate(async ({ name, file }) => {
    const ctx = window.SillyTavern.getContext(), id = ctx.characters.findIndex(card => card.name === name);
    if (id < 0) throw new Error('Synthetic character missing');
    if (Number(ctx.characterId) !== id) await (await import('/script.js')).selectCharacterById(id, { switchMenu: false });
    if (window.SillyTavern.getContext().chatId !== file) await window.SillyTavern.getContext().openCharacterChat(file);
  }, { name, file });
  await expect.poll(() => page.evaluate(() => window.SillyTavern.getContext().chatId)).toBe(file);
}
const data = page => page.evaluate(key => window.SillyTavern.getContext().chatMetadata[key], key);
const prompt = page => page.evaluate(() => window.SillyTavern.getContext().extensionPrompts['st-stage::app:chronicle']?.value || '');
async function dismissSaveToast(page) {
  // The native save-error toast is sticky and covers the phone's toolbar on narrow screens.
  const toast = page.locator('#toast-container .toast').filter({ hasText: '检查服务器连接' });
  if (await toast.first().isVisible()) await toast.first().click();
  await expect(toast).toHaveCount(0);
}

test('chronicle save: failed generation, revision and deletion preserve cursor and recover on disk', async ({ page }, info) => {
  test.setTimeout(180000);
  const name = `Chronicle Save ${info.project.name}`, file = `Chronicle-save-${info.project.name}`;
  const requests = [], errors = [], checkpoints = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('language', 'zh-cn'));
  await page.route('**/chronicle-model/chat/completions', route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { choices: [{ message: { content: JSON.stringify({ summary: '一起看花', text: '两人在院子里看到了第一朵梅花。', timeSpan: '2026-12-05', keyDialogue: [] }) } }] } });
  });
  await navigate(page);
  await page.evaluate(async name => {
    const ctx = window.SillyTavern.getContext();
    const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ ch_name: name, first_mes: '2026-12-05，两人在院子里看到了第一朵梅花。' }) });
    if (!response.ok) throw new Error('Synthetic character creation failed');
    const settings = ctx.extensionSettings.sprite_overlay;
    settings.showPhone = true; settings.phone = { x: 8, y: 8, open: false };
    settings.apps.chronicle = { autoGenerate: false, autoCalendar: false };
    settings.apps.theater = { autoGenerate: false };
    settings.apps['wechat-sister'] = { config: { autoMoments: false } };
    settings.apps['story-ai'] = { apiKey: 'synthetic', model: 'test', apiUrl: `${location.origin}/chronicle-model/chat/completions` };
    // Await this save; an unrelated settings response can precede a debounced save.
    await (await import('/script.js')).saveSettings();
  }, name);
  await navigate(page, true);
  expect(await page.evaluate(() => window.SillyTavern.getContext().extensionSettings.sprite_overlay.apps['story-ai'].apiUrl))
    .toBe(new URL('/chronicle-model/chat/completions', page.url()).href);
  await openChat(page, name, file);
  const original = await page.evaluate(async () => {
    const ctx = window.SillyTavern.getContext(); await ctx.saveMetadata();
    return { avatar: ctx.characters[ctx.characterId].avatar, messages: ctx.chat.map(message => message.mes) };
  });
  const diskFile = path.join(env.data, 'default-user', 'chats', original.avatar.replace(/\.[^.]+$/, ''), `${file}.jsonl`);
  const disk = () => JSON.parse(readFileSync(diskFile, 'utf8').split('\n')[0]).chat_metadata[key];
  const failWrites = () => page.route('**/api/chats/save', route => route.fulfill({ status: 500, json: { error: 'controlled write failure' } }));
  const status = page.locator('.ch-status').first();
  const organize = page.getByRole('button', { name: '整理', exact: true });
  const saveRevision = page.getByRole('button', { name: '保存修订', exact: true });
  const summary = page.locator('[data-edit-field="summary"]');
  const cards = page.locator('.ch-card');
  await openChronicle(page); await failWrites(); await organize.click();
  await expect(status).toContainText('纪要未保存到聊天文件');
  await dismissSaveToast(page);
  expect(await data(page)).toBeUndefined(); expect(disk()).toBeUndefined(); expect(await prompt(page)).toBe('');
  await expect(cards).toHaveCount(0); checkpoints.push('failed generation: no entry, cursor or injection');
  await page.unroute('**/api/chats/save'); await organize.click();
  await expect(cards).toHaveCount(1); await expect(organize).toBeEnabled();
  expect(requests).toHaveLength(2);
  expect(requests[0].messages).toEqual(requests[1].messages);
  expect(disk()).toMatchObject({ lastMessageIndex: 0, entries: [{ code: 'AM0001', startIndex: -1 }] });
  await expect.poll(() => prompt(page)).toContain('一起看花');
  checkpoints.push('retry summarizes the same messages and commits one entry');

  await cards.locator('summary').click();
  await page.getByRole('button', { name: '✏️ 修订纪要', exact: true }).click();
  await summary.fill('保存失败后保留的修订'); await failWrites(); await saveRevision.click();
  await expect(status).toContainText('纪要未保存到聊天文件');
  await dismissSaveToast(page);
  await expect(summary).toHaveValue('保存失败后保留的修订');
  expect((await data(page)).entries[0].summary).toBe('一起看花'); expect(disk().entries[0].summary).toBe('一起看花');
  expect(await prompt(page)).toContain('一起看花'); checkpoints.push('failed edit: original entry/injection and draft retained');
  await page.screenshot({ path: path.join(env.output, `${info.project.name}-chronicle-failed-edit.png`) });
  await page.unroute('**/api/chats/save'); await saveRevision.click();
  await expect(summary).toHaveCount(0); expect(disk().entries[0].summary).toBe('保存失败后保留的修订');

  await cards.locator('summary').click();
  await page.getByRole('button', { name: '✏️ 修订纪要', exact: true }).click();
  await summary.fill('回读恢复后的修订');
  await page.route('**/api/chats/get', route => route.fulfill({ status: 503, json: { error: 'controlled readback failure' } }));
  await saveRevision.click(); await expect(status).toContainText('无法回读聊天文件');
  expect(disk().entries[0].summary).toBe('回读恢复后的修订');
  expect((await data(page)).entries[0].summary).toBe('保存失败后保留的修订');
  await expect(summary).toHaveValue('回读恢复后的修订');
  await page.unroute('**/api/chats/get'); await saveRevision.click(); await expect(summary).toHaveCount(0);
  checkpoints.push('readback failure: no false success, explicit retry recovers');

  await page.locator('details.so-app-fold > summary').filter({ hasText: '设置' }).click();
  const remove = page.getByRole('button', { name: '删除最后一条纪要', exact: true });
  await failWrites(); page.once('dialog', dialog => dialog.accept()); await remove.click();
  await expect(status).toContainText('纪要未保存到聊天文件');
  await dismissSaveToast(page);
  expect((await data(page)).lastMessageIndex).toBe(0); expect(disk().entries).toHaveLength(1);
  await page.unroute('**/api/chats/save'); page.once('dialog', dialog => dialog.accept()); await remove.click();
  await expect(cards).toHaveCount(0); await expect(organize).toBeEnabled();
  expect(disk()).toMatchObject({ entries: [], lastMessageIndex: -1 });
  await navigate(page, true); await openChat(page, name, file); await openChronicle(page);
  expect(await data(page)).toMatchObject({ entries: [], lastMessageIndex: -1 });
  expect(await prompt(page)).toBe(''); checkpoints.push('failed deletion preserves cursor; successful deletion survives reload');
  await organize.click(); await expect(cards).toHaveCount(1); await expect(organize).toBeEnabled();
  expect(disk().entries).toHaveLength(1); expect(requests).toHaveLength(3);
  expect(await page.evaluate(() => window.SillyTavern.getContext().chat.map(message => message.mes))).toEqual(original.messages);
  expect(errors).toEqual([]); checkpoints.push('deleted range can be summarized again; main chat unchanged');
  await page.screenshot({ path: path.join(env.output, `${info.project.name}-chronicle-recovered.png`) });
  writeFileSync(path.join(env.output, `${info.project.name}-chronicle-save.json`), JSON.stringify({ requests: requests.length, checkpoints, final: disk(), errors }, null, 2));
});
