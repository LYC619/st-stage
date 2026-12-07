import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const env = JSON.parse(readFileSync(process.env.ST_HOST_ENV, 'utf8'));
const key = 'st_stage_appointments';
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
async function app(page, id) {
  if (await page.locator('#sprite-overlay-root').isVisible()) await page.locator('.sprite-overlay-close').click();
  if (!await page.locator('.so-phone-shell').isVisible()) await page.locator('.so-phone-fab').click();
  await page.locator('.so-phone-homebtn').click();
  await page.locator(`.so-phone-app-icon[data-app-id="${id}"]`).click();
}
async function chat(page, name, file) {
  await page.evaluate(async ({ name, file }) => {
    const ctx = window.SillyTavern.getContext(), id = ctx.characters.findIndex(card => card.name === name);
    if (id < 0) throw new Error('Synthetic character missing');
    if (Number(ctx.characterId) !== id) await (await import('/script.js')).selectCharacterById(id, { switchMenu: false });
    if (window.SillyTavern.getContext().chatId !== file) await window.SillyTavern.getContext().openCharacterChat(file);
  }, { name, file });
  await expect.poll(() => page.evaluate(() => window.SillyTavern.getContext().chatId)).toBe(file);
}
const book = page => page.evaluate(key => window.SillyTavern.getContext().chatMetadata[key], key);
async function calendar(page) { await app(page, 'chronicle'); await page.getByRole('tab', { name: '日历', exact: true }).click(); }

test('appointments: durable letters, explicit memories, failed saves and copied branch isolation', async ({ page }, info) => {
  test.setTimeout(150000);
  const name = `Appointments ${info.project.name}`, file = `Appointments-${info.project.name}`;
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('language', 'zh-cn'));
  await page.route('**/appointment-model/chat/completions', route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { choices: [{ message: { content: JSON.stringify({ text: '还记得今天一起看花的约定吗？' }) } }] } });
  });
  await navigate(page);
  await page.evaluate(async name => {
    const ctx = window.SillyTavern.getContext();
    const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ ch_name: name, first_mes: '约好 2026-12-06 一起去看花。' }) });
    if (!response.ok) throw new Error('Synthetic character creation failed');
    const settings = ctx.extensionSettings.sprite_overlay;
    settings.showPhone = true; settings.phone = { x: 8, y: 8, open: false };
    settings.apps.chronicle = { autoGenerate: false, autoCalendar: false };
    settings.apps.theater = { autoGenerate: false };
    settings.apps['wechat-sister'] = { config: { autoMoments: false } };
    settings.apps['story-ai'] = { apiKey: 'synthetic', model: 'test', apiUrl: `${location.origin}/appointment-model/chat/completions` };
    // Await this save; an unrelated settings response can precede a debounced save.
    await (await import('/script.js')).saveSettings();
  }, name);
  await navigate(page, true);
  expect(await page.evaluate(() => window.SillyTavern.getContext().extensionSettings.sprite_overlay.apps['story-ai'].apiUrl))
    .toBe(new URL('/appointment-model/chat/completions', page.url()).href);
  await chat(page, name, file);
  await page.evaluate(async () => {
    const ctx = window.SillyTavern.getContext();
    ctx.chatMetadata.st_stage_story_state = { v: 1, stat_data: { 时间: { 年: 2026, 月: 12, 日: 5 } } };
    await ctx.saveMetadata();
  });
  await calendar(page);
  await page.getByRole('button', { name: '记个约定', exact: true }).click();
  await page.getByLabel('约定内容', { exact: true }).fill('一起去看花');
  await page.getByLabel('剧情日期（可留空）', { exact: true }).fill('2026-12-06');
  await page.getByLabel('记录来源', { exact: true }).selectOption({ index: 1 });
  await page.getByRole('button', { name: '保存约定', exact: true }).click();
  await expect(page.locator('.ap-feedback')).toHaveText('约定已记下。');
  expect((await book(page)).autoLetters).toBe(false);
  await page.getByLabel('允许约定到期时来信', { exact: true }).check();
  await expect.poll(async () => (await book(page)).autoLetters).toBe(true);
  expect(requests).toHaveLength(0);
  await page.evaluate(async () => {
    const ctx = window.SillyTavern.getContext(); ctx.chatMetadata.st_stage_story_state.stat_data.时间.日 = 6; await ctx.saveMetadata();
  });
  await navigate(page, true); await chat(page, name, file);
  await expect.poll(async () => (await book(page))?.items[0]?.letters.length).toBe(1);
  expect(requests).toHaveLength(1); expect((await book(page)).items[0].status).toBe('planned');
  const first = await page.evaluate(() => {
    const ctx = window.SillyTavern.getContext(); return { avatar: ctx.characters[ctx.characterId].avatar, messages: ctx.chat.map(message => message.mes) };
  });
  const diskFile = path.join(env.data, 'default-user', 'chats', first.avatar.replace(/\.[^.]+$/, ''), `${file}.jsonl`);
  const diskBook = () => JSON.parse(readFileSync(diskFile, 'utf8').split('\n')[0]).chat_metadata[key];
  expect(diskBook().items[0].letters).toHaveLength(1);
  await app(page, 'wechat-sister');
  await page.locator('.ap-inbox button').click();
  await expect(page.locator('#wt-appointment-memories')).toContainText('还记得今天一起看花的约定吗？');
  await page.screenshot({ path: path.join(env.output, `${info.project.name}-appointment-letter.png`) });
  await navigate(page, true); await chat(page, name, file);
  await calendar(page); expect(requests).toHaveLength(1);
  await page.getByRole('button', { name: '确认已完成', exact: true }).click();
  await page.getByLabel('实际发生了什么', { exact: true }).fill('我们一起看到了第一朵梅花。');
  await page.getByRole('button', { name: '确认完成并留下回忆', exact: true }).click();
  await expect(page.locator('.ap-feedback')).toContainText('已确认结果');
  await page.getByRole('button', { name: '去微信', exact: true }).click();
  await expect(page.locator('#wt-appointment-memories')).toContainText('我们一起看到了第一朵梅花。');
  expect(await page.evaluate(() => window.SillyTavern.getContext().chat.map(message => message.mes))).toEqual(first.messages);
  expect(diskBook().items[0].outcome.text).toBe('我们一起看到了第一朵梅花。');
  await page.screenshot({ path: path.join(env.output, `${info.project.name}-appointment-memory.png`) });

  await calendar(page); await page.getByRole('button', { name: '记个约定', exact: true }).click();
  await page.getByLabel('约定内容', { exact: true }).fill('保存失败后仍保留的约定');
  await page.route('**/api/chats/save', route => route.fulfill({ status: 500, json: { error: 'controlled write failure' } }));
  await page.getByRole('button', { name: '保存约定', exact: true }).click();
  await expect(page.locator('.ap-feedback')).toContainText('未保存到聊天文件');
  expect(diskBook().items).toHaveLength(1);
  await expect(page.getByLabel('约定内容', { exact: true })).toHaveValue('保存失败后仍保留的约定');
  await page.unroute('**/api/chats/save');
  await page.getByRole('button', { name: '保存约定', exact: true }).click();
  await expect(page.locator('.ap-feedback')).toHaveText('约定已记下。');
  expect(diskBook().items).toHaveLength(2);
  const original = await book(page);
  await chat(page, name, `${file}-branch`);
  await page.evaluate(async ({ key, original }) => {
    const ctx = window.SillyTavern.getContext(); ctx.chatMetadata[key] = original;
    ctx.chatMetadata.st_stage_story_state = { v: 1, stat_data: { 时间: { 年: 2026, 月: 12, 日: 6 } } }; await ctx.saveMetadata();
  }, { key, original });
  await navigate(page, true); await chat(page, name, `${file}-branch`); await calendar(page);
  await expect(page.locator('.ap-list')).toContainText('这些约定来自原聊天');
  expect(requests).toHaveLength(1); expect(errors).toEqual([]);
  writeFileSync(path.join(env.output, `${info.project.name}-appointments.json`), JSON.stringify({ requests: requests.length, original, disk: diskBook(), errors, checks: ['real disk readback', 'due date', 'reload deduplication', 'explicit memory', 'main chat unchanged', 'HTTP 500 recovery', 'copied branch paused'] }, null, 2));
});
