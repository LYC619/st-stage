import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const env = JSON.parse(readFileSync(process.env.ST_HOST_ENV, 'utf8'));
async function navigate(page, reload = false) {
  const ready = page.waitForEvent('console', { predicate: message => message.text() === 'Event emitted: app_ready', timeout: 45000 });
  if (reload) await page.reload({ waitUntil: 'domcontentloaded' }); else await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect.poll(async () => {
    const dialog = page.locator('dialog[open]').filter({ has: page.locator('.onboarding') });
    if (await dialog.isVisible()) await dialog.locator('.popup-button-ok').click();
    return page.evaluate(async () => (await import('/script.js')).settingsReady);
  }, { timeout: 45000 }).toBe(true);
  await ready; await page.locator('.so-phone-fab').waitFor({ state: 'attached' });
}
async function packs(page) {
  if (await page.locator('#sprite-overlay-root').isVisible()) await page.locator('.sprite-overlay-close').click();
  if (!await page.locator('.so-phone-shell').isVisible()) await page.locator('.so-phone-fab').click();
  await page.locator('.so-phone-homebtn').click(); await page.locator('.so-phone-app-icon[data-app-id="chronicle"]').click();
  await page.getByRole('tab', { name: '故事', exact: true }).click();
  await page.locator('.sj-nav').getByRole('button', { name: '玩法', exact: true }).click();
}
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();
test('backlog packs: variable conflicts, settings readback retry, export and interrupted undo recovery', async ({ page }, info) => {
  test.setTimeout(240000); const name = `PackExtras-${info.project.name}`, errors = [], checks = [];
  page.on('pageerror', error => errors.push(error.message)); await page.addInitScript(() => localStorage.setItem('language', 'zh-cn'));
  await navigate(page);
  await page.evaluate(async name => {
    const ctx = window.SillyTavern.getContext();
    await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ ch_name: name, first_mes: '放学后的教室。' }) });
    const settings = ctx.extensionSettings.sprite_overlay;
    settings.showPhone = true; settings.phone = { x: 8, y: 8, open: false }; settings.apps.chronicle = { autoGenerate: false, autoCalendar: false };
    settings.apps.newvar = { enabled: false, schema: { id: 'existing', name: '现有方案', version: 1, variables: [{ key: '时间', type: 'string', default: '保留', description: '' }] }, customTemplates: [] };
    settings.apps.appearance = { theme: 'tavern' }; settings.apps['story-ai'] = { apiKey: 'DO_NOT_EXPORT_SYNTHETIC', model: 'unused' };
    await (await import('/script.js')).saveSettings();
  }, name);
  await navigate(page, true);
  const openChat = async () => page.evaluate(async name => {
    const ctx = window.SillyTavern.getContext(); await ctx.selectCharacterById(ctx.characters.findIndex(card => card.name === name), { switchMenu: false });
    await window.SillyTavern.getContext().openCharacterChat(name); await window.SillyTavern.getContext().saveMetadata();
  }, name);
  await openChat(); await packs(page); await click(page, '预览校园日常');
  await expect(page.locator('.sj-editor')).toContainText('冲突路径：时间.日期');
  await page.getByLabel('变量模板如何加入', { exact: true }).selectOption('merge'); await page.getByLabel('同名或父子路径冲突时', { exact: true }).selectOption('replace');
  await page.getByLabel('应用包内手机外观（替换账户当前外观）', { exact: true }).check();
  let rejectedReadback = false;
  await page.route('**/api/settings/get', route => {
    if (!rejectedReadback) { rejectedReadback = true; return route.fulfill({ status: 503, json: { error: 'controlled readback failure' } }); }
    return route.continue();
  });
  await click(page, '按预览加入故事'); await expect(page.locator('.sj-feedback')).toContainText('故事条目已加入');
  expect(rejectedReadback).toBe(true); await expect(page.locator('.sj-editor')).toBeVisible(); await page.unroute('**/api/settings/get');
  await click(page, '按预览加入故事'); await expect(page.locator('.sj-editor')).toBeHidden(); await expect(page.locator('.sj-feedback')).toContainText('玩法已加入');
  const state = await page.evaluate(() => { const ctx = window.SillyTavern.getContext(); return { apps: ctx.extensionSettings.sprite_overlay.apps, journal: ctx.chatMetadata.st_stage_story_journal, appointments: ctx.chatMetadata.st_stage_appointments }; });
  expect(state.journal.scenes).toHaveLength(1); expect(state.appointments.items).toHaveLength(2);
  expect(state.apps.newvar.schema.variables.some(row => row.key === '时间')).toBe(false); expect(state.apps.newvar.schema.variables.some(row => row.key === '时间.日期')).toBe(true);
  expect(state.apps.newvar.enabled).toBe(false); expect(state.apps.appearance.theme).toBe('daylight'); checks.push('readback failure retains preview; retry does not duplicate story entries; parent path replacement and explicit appearance apply');
  await click(page, '导出当前玩法配置'); await page.getByLabel('附带当前变量方案（只含定义与默认值）', { exact: true }).check(); await page.getByLabel('附带当前手机外观', { exact: true }).check();
  const downloading = page.waitForEvent('download'); await click(page, '下载玩法包'); const exported = path.join(env.output, `${info.project.name}-play-extras.json`); await (await downloading).saveAs(exported);
  const output = readFileSync(exported, 'utf8'), pack = JSON.parse(output); expect(pack.variables.variables.some(row => row.key === '时间.日期')).toBe(true); expect(pack.appearance.theme).toBe('daylight'); expect(output).not.toContain('DO_NOT_EXPORT_SYNTHETIC');
  await click(page, '取消导出'); let rejectedUndo = false;
  await page.route('**/api/chats/save', route => {
    const record = route.request().postDataJSON()?.chat?.[0]?.chat_metadata?.st_stage_chapter_restore;
    if (record?.status === 'undone') { rejectedUndo = true; return route.fulfill({ status: 500, json: { error: 'controlled completion failure' } }); }
    return route.continue();
  });
  await click(page, '撤销上次玩法的变量／外观变更'); await expect(page.locator('.sj-feedback')).toContainText('未保存到聊天文件'); expect(rejectedUndo).toBe(true);
  await page.unroute('**/api/chats/save'); await navigate(page, true); await openChat(); await packs(page);
  await expect(page.locator('.sj-list')).toContainText('上次撤销尚未核对完成'); await click(page, '撤销上次玩法的变量／外观变更'); await expect(page.locator('.sj-feedback')).toContainText('已撤销变量／外观变更');
  const after = await page.evaluate(() => { const ctx = window.SillyTavern.getContext(); return { apps: ctx.extensionSettings.sprite_overlay.apps, record: ctx.chatMetadata.st_stage_chapter_restore }; });
  expect(after.apps.appearance.theme).toBe('tavern'); expect(after.apps.newvar.schema.variables).toHaveLength(1); expect(after.apps.newvar.schema.variables[0].key).toBe('时间'); expect(after.record.status).toBe('undone');
  checks.push('export carries definitions/appearance without API config; interrupted undo can finish after host reload');
  expect(errors).toEqual([]); writeFileSync(path.join(env.output, `${info.project.name}-play-extras-checks.json`), JSON.stringify({ checks, errors }, null, 2));
});
