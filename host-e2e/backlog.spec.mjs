import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import JSZip from 'jszip';
import { restoreAccount, rollbackAccount } from '../scripts/restore-account.mjs';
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
async function app(page, id) {
  if (await page.locator('#sprite-overlay-root').isVisible()) await page.locator('.sprite-overlay-close').click();
  if (!await page.locator('.so-phone-shell').isVisible()) await page.locator('.so-phone-fab').click();
  await page.locator('.so-phone-homebtn').click(); await page.locator(`.so-phone-app-icon[data-app-id="${id}"]`).click();
}
async function story(page, tab) {
  await app(page, 'chronicle'); await page.getByRole('tab', { name: '故事', exact: true }).click();
  await page.locator('.sj-nav').getByRole('button', { name: tab, exact: true }).click();
}
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();
const journal = page => page.evaluate(() => window.SillyTavern.getContext().chatMetadata.st_stage_story_journal);

async function settleHostSaves(page) {
  await page.evaluate(async () => {
    const script = await import('/script.js'), extensions = await import('/scripts/extensions.js');
    script.cancelDebouncedChatSave(); extensions.cancelDebouncedMetadataSave();
    // isChatSaving is still false during the host's initial 100 ms polling window.
    // Await its save path on the current page so older pending saves finish before switching.
    await script.saveMetadata();
    script.cancelDebouncedChatSave(); extensions.cancelDebouncedMetadataSave();
  });
  await expect.poll(() => page.evaluate(async () => (await import('/script.js')).isChatSaving)).toBe(false);
}

test('backlog: annual actions, automatic scenes, chapter attachments, renderer and phone controls', async ({ page }, info) => {
  test.setTimeout(300000); const name = `Backlog-${info.project.name}`, checks = [], requests = [], errors = [];
  let releaseBranches;
  const branchResponse = new Promise(resolve => { releaseBranches = resolve; });
  page.on('pageerror', error => errors.push(error.message)); await page.addInitScript(() => localStorage.setItem('language', 'zh-cn'));
  await page.route('**/backlog-ai/chat/completions', async route => {
    requests.push(route.request().postDataJSON());
    await branchResponse;
    return route.fulfill({ json: { choices: [{ message: { content: JSON.stringify({ branches: [{ id: 'a', text: '你可能沿着河岸找到旧信。' }, { id: 'b', text: '你可能在小店遇见友人。' }] }) } }] } });
  });
  await navigate(page);
  await page.evaluate(async name => {
    const ctx = window.SillyTavern.getContext(), settings = ctx.extensionSettings.sprite_overlay;
    await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ ch_name: name, first_mes: '到河边看看。' }) });
    settings.showPhone = true; settings.phone = { x: 8, y: 8, open: false }; settings.apps.chronicle = { autoGenerate: false, autoCalendar: false }; settings.apps.theater = { autoGenerate: false };
    settings.apps['story-ai'] = { apiKey: 'synthetic', model: 'test', apiUrl: `${location.origin}/backlog-ai/chat/completions` };
    settings.apps.renderer = { enabled: true, cardsEnabled: true, galEnabled: false, battleEnabled: false, reducedMotion: true };
    settings.apps.appearance = { theme: 'tavern' }; settings.apps.newvar = { enabled: false };
    const state = { mood: 60, interest: 15, money: 0, updatedAt: 0, contactLocation: '', playerLocation: '' };
    const contacts = Object.fromEntries(['Alice', 'Bob'].map(person => [`avatar:${person}.png`, { id: `avatar:${person}.png`, name: person, kind: 'character', card: { name: person, avatar: `${person}.png` } }]));
    settings.apps['wechat-sister'] = { config: { autoMoments: false }, contacts, conversations: { 'group:test': { scopeKey: 'group:test', conversationType: 'group', memberIds: Object.keys(contacts), title: '测试群', characterName: '测试群', currentDay: 1, state, memberStates: {}, messages: [{ sender: 'contact', contactId: 'avatar:Alice.png', type: 'text', content: '章节前的微信', time: { day: 1, hour: 1, minute: 0 } }] } } };
    await (await import('/script.js')).saveSettings();
  }, name);
  await navigate(page, true);
  await page.evaluate(async name => {
    const ctx = window.SillyTavern.getContext(); await ctx.selectCharacterById(ctx.characters.findIndex(card => card.name === name), { switchMenu: false }); await window.SillyTavern.getContext().openCharacterChat(name);
    const current = window.SillyTavern.getContext(); current.chatMetadata.st_stage_story_state = { v: 1, stat_data: { 时间: { 年: 2026, 月: 12, 日: 6, 时: 18, 分: 30 } } }; await current.saveMetadata();
  }, name);
  await app(page, 'chronicle'); await page.getByRole('tab', { name: '日历', exact: true }).click();
  await page.getByLabel('2026-12-06 当日约定', { exact: true }).fill('保留这份备忘');
  await page.route('**/api/chats/save', route => route.fulfill({ status: 500, json: { error: true } }));
  await page.locator('.ch-day[data-today="true"]').getByRole('button', { name: '记下', exact: true }).click();
  await expect(page.locator('.ch-status').filter({ hasText: '未保存' })).toHaveCount(1); await expect(page.getByLabel('2026-12-06 当日约定', { exact: true })).toHaveValue('保留这份备忘');
  await page.unroute('**/api/chats/save'); await page.locator('.ch-day[data-today="true"]').getByRole('button', { name: '记下', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.SillyTavern.getContext().chatMetadata.st_stage_calendar?.notes?.['2026-12-06'])).toBe('保留这份备忘');
  checks.push('calendar save failure retains draft and retries to disk');
  await click(page, '记个约定'); await page.getByLabel('约定内容', { exact: true }).fill('每年生日'); await page.getByLabel('约定对象', { exact: true }).selectOption({ label: name });
  await page.getByLabel('剧情日期（可留空）', { exact: true }).fill('2025-12-06'); await page.getByLabel('重复规则', { exact: true }).selectOption('birthday'); await click(page, '保存约定');
  await expect.poll(() => page.evaluate(() => window.SillyTavern.getContext().chatMetadata.st_stage_appointments.items.filter(item => item.seriesId).length)).toBe(1);
  expect(requests).toHaveLength(0); checks.push('annual occurrence is created without AI or automatic letters');
  await story(page, '待办'); await click(page, '准备一件事'); await page.getByLabel('待办标题', { exact: true }).fill('送一本旧书'); await page.getByLabel('准备说的话或做的事', { exact: true }).fill('把旧书递给你');
  await page.getByRole('group', { name: '涉及的人', exact: true }).getByLabel(name, { exact: true }).check(); await click(page, '保存准备事项');
  expect((await journal(page)).memories).toHaveLength(0); await click(page, '核对并确认结果'); await page.getByLabel('实际发生的结果', { exact: true }).fill('TA 收下旧书并道谢'); await click(page, '确认结果并更新手帐');
  await expect.poll(async () => (await journal(page)).memories.length).toBe(1); checks.push('gift updates memory only after result confirmation');
  await story(page, '场景'); await click(page, '布置一个场景'); await page.getByLabel('场景名称', { exact: true }).fill('赠书后的黄昏'); await page.getByLabel('开始剧情日期（可留空）', { exact: true }).fill('2026-12-06');
  await page.getByLabel('开始时刻 HH:mm（可留空）', { exact: true }).fill('18:00'); await page.getByLabel('结束时刻 HH:mm（可留空）', { exact: true }).fill('19:00'); await page.getByLabel('需要已经发生的事', { exact: true }).selectOption({ label: '待办已确认：送一本旧书' }); await click(page, '保存场景');
  await expect(page.locator('.sj-editor')).toBeHidden(); await page.getByLabel('场景切换方式', { exact: true }).selectOption('auto'); await expect(page.locator('.sj-stage')).toContainText('赠书后的黄昏'); checks.push('date, clock and confirmed event trigger one scene');
  await app(page, 'wechat-sister'); await page.locator('#wt-conversations .wt-conversation[data-conversation="group:test"]').click(); await page.locator('#wt-input-text').fill('@Ali');
  await expect(page.locator('.wt-mention-suggestions')).toBeVisible(); await page.locator('#wt-input-text').press('Enter'); await expect(page.locator('#wt-input-text')).toHaveValue('@Alice '); expect(requests).toHaveLength(0);
  await page.locator('#wt-input-text').fill(''); checks.push('group mention Enter selects without sending');
  const handle = page.getByRole('slider', { name: '调整手机宽度' }); await handle.focus(); await handle.press('End');
  const width = await page.locator('.so-phone-shell').evaluate(node => node.getBoundingClientRect().width); expect(width).toBeLessThanOrEqual(info.project.name === 'mobile' ? 374 : 640);
  await handle.press('Home'); checks.push('phone width responds to keyboard and viewport clamp');
  await story(page, '章节'); await click(page, '记下当前章节'); await page.getByLabel('章节标题', { exact: true }).fill('赠书章'); await page.getByLabel('章节回顾', { exact: true }).fill('旧书与黄昏');
  await page.getByLabel('微信当前可见会话，含账户私聊与当前分支历史', { exact: true }).check(); await page.getByLabel('手机外观（账户范围）', { exact: true }).check(); await click(page, '保存章节快照'); await expect(page.locator('.sj-editor')).toBeHidden();
  await page.evaluate(async () => { const settings = window.SillyTavern.getContext().extensionSettings.sprite_overlay; settings.apps.appearance = { theme: 'daylight' }; settings.apps['wechat-sister'].conversations['group:test'].messages[0].content = '账户后来的微信'; await (await import('/script.js')).saveSettings(); });
  await click(page, '预览微信／变量方案／外观恢复'); await page.getByLabel('微信当前可见会话，含账户私聊与当前分支历史', { exact: true }).check(); await page.getByLabel('手机外观（账户范围）', { exact: true }).check(); await click(page, '按所选范围恢复');
  await expect(page.locator('.sj-feedback')).toContainText('附属状态已恢复');
  const restored = await page.evaluate(() => { const apps = window.SillyTavern.getContext().extensionSettings.sprite_overlay.apps; return { theme: apps.appearance.theme, messages: Object.values(apps['wechat-sister'].conversations).flatMap(conv => conv.messages.map(message => message.content)) }; });
  expect(restored.theme).toBe('tavern'); expect(restored.messages).toContain('账户后来的微信'); expect(restored.messages).toContain('章节前的微信');
  page.once('dialog', dialog => dialog.accept()); await click(page, '撤销上次附属状态恢复'); await expect(page.locator('.sj-feedback')).toContainText('已撤销'); checks.push('chapter restores a separate WeChat branch and verified account appearance, then undoes');
  await page.evaluate(async () => {
    const ctx = window.SillyTavern.getContext(); const block = { version: 1, mode: 'cards', title: '去哪儿', cards: [{ id: 'a', title: '河岸', description: '沿河寻找', action: '去河岸。' }, { id: 'b', title: '小店', description: '向店主打听', action: '去小店。' }] };
    const message = { name: 'Narrator', is_user: false, is_system: false, send_date: 'backlog-choice', mes: `<STStageRender>${JSON.stringify(block)}</STStageRender>`, extra: {} }; ctx.chat.push(message); ctx.addOneMessage(message); await ctx.saveMetadata(); await ctx.eventSource.emit(ctx.eventTypes.MESSAGE_RECEIVED, ctx.chat.length - 1); await ctx.eventSource.emit(ctx.eventTypes.CHARACTER_MESSAGE_RENDERED, ctx.chat.length - 1);
  });
  await page.locator('.so-phone-close').click(); await expect(page.locator('.st-render-branches-generate')).toBeVisible();
  let rejectBranches = true;
  await page.route('**/api/settings/get', route => rejectBranches ? route.fulfill({ status: 503, json: { error: 'controlled renderer readback failure' } }) : route.continue());
  await click(page, '推演全部分支（请求一次 AI）'); await expect(page.locator('.st-render-card-remember').first()).toBeDisabled(); releaseBranches();
  await expect(page.locator('.st-render-cards-status')).toContainText('无法回读'); rejectBranches = false;
  await click(page, '重试保存分支'); await expect(page.locator('.st-render-cards-status')).toContainText('分支已保存'); await page.unroute('**/api/settings/get');
  expect(requests).toHaveLength(1); await page.locator('.st-render-card-remember').first().click(); await expect(page.locator('.st-render-cards-status')).toContainText('选择已保存');
  await expect(page.locator('#send_textarea')).toHaveValue(''); checks.push('renderer generates and saves hypothetical previews without sending');
  await navigate(page, true); await page.evaluate(async name => { const ctx = window.SillyTavern.getContext(); await ctx.selectCharacterById(ctx.characters.findIndex(card => card.name === name), { switchMenu: false }); await window.SillyTavern.getContext().openCharacterChat(name); }, name);
  await expect(page.locator('.st-render-card-saved')).toHaveCount(1); await expect(page.locator('.st-render-card-branch').first()).toContainText('旧信');
  expect(errors).toEqual([]); await page.screenshot({ path: path.join(env.output, `${info.project.name}-backlog-story.png`) });
  writeFileSync(path.join(env.output, `${info.project.name}-backlog-story.json`), JSON.stringify({ checks, requests: requests.length, errors }, null, 2));
});

test('backlog: ZIP online roundtrip, complete account restore and material migration', async ({ page }, info) => {
  test.setTimeout(240000); const checks = [], suffix = info.project.name, errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('language', 'zh-cn')); await navigate(page);
  const card = await page.evaluate(async suffix => {
    const ctx = window.SillyTavern.getContext(), headers = ctx.getRequestHeaders(); const response = await fetch('/api/characters/create', { method: 'POST', headers, body: JSON.stringify({ ch_name: `ZipSource-${suffix}`, first_mes: 'ZIP 里的原始消息' }) }); const avatar = await response.text();
    const png = await fetch('/api/characters/export', { method: 'POST', headers, body: JSON.stringify({ avatar_url: avatar, format: 'png' }) });
    const settings = ctx.extensionSettings.sprite_overlay; settings.showPhone = true; settings.phone = { x: 8, y: 8, open: false };
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 8; const drawing = canvas.getContext('2d'); drawing.fillStyle = '#889944'; drawing.fillRect(2, 2, 4, 4); const url = canvas.toDataURL('image/png');
    settings.packs = [...settings.packs.filter(pack => pack.id !== 'asset-test'), { id: 'asset-test', name: '素材测试', sprites: [{ tag: '微笑', url }, { tag: '开心', url }] }]; await (await import('/script.js')).saveSettings();
    return Array.from(new Uint8Array(await png.arrayBuffer()));
  }, suffix);
  await navigate(page, true);
  const zip = new JSZip(), imported = `Restored-${suffix}`;
  zip.file(`characters/${imported}.png`, new Uint8Array(card)); zip.file(`chats/${imported}/RestoredChat.jsonl`, JSON.stringify({ chat_metadata: { synthetic: suffix } }) + '\n' + JSON.stringify({ name: imported, is_user: false, mes: 'ZIP_ROUNDTRIP', send_date: 'synthetic' }) + '\n');
  zip.file(`worlds/Backlog-${suffix}.json`, JSON.stringify({ entries: {} })); zip.file(`OpenAI Settings/Backlog-${suffix}.json`, JSON.stringify({ temperature: 0.42 })); zip.file('settings.json', JSON.stringify({ extension_settings: { regex: [] }, world_info_settings: { world_info: { globalSelect: [] } } })); zip.file('User Avatars/unsupported.txt', 'offline only');
  const buffer = await zip.generateAsync({ type: 'nodebuffer' }); await app(page, 'cloud-export'); await click(page, '导入 ZIP / 账户恢复');
  await page.getByLabel('选择酒馆备份 ZIP（最多 128 MB）').setInputFiles({ name: 'test.zip', mimeType: 'application/zip', buffer }); await expect(page.locator('.so-app-modal')).toContainText('识别 6 个文件');
  await page.locator('.so-app-modal label').filter({ hasText: 'settings.json' }).getByRole('checkbox').check();
  const beforeDownload = page.waitForEvent('download'); await click(page, '按清单恢复（先备份同名项）'); await (await beforeDownload).saveAs(path.join(env.output, `${suffix}-before-restore.zip`));
  await expect(page.locator('.so-app-modal')).toContainText('恢复完成');
  const disk = path.join(env.data, 'default-user'); expect(readFileSync(path.join(disk, 'chats', imported, 'RestoredChat.jsonl'), 'utf8')).toContain('ZIP_ROUNDTRIP'); expect(JSON.parse(readFileSync(path.join(disk, 'OpenAI Settings', `Backlog-${suffix}.json`), 'utf8')).temperature).toBe(0.42); checks.push('online ZIP imports real PNG/chat/world/preset/settings and downloads replacement backup');
  const accountDownload = page.waitForEvent('download'); await click(page, '下载当前账户完整备份'); const accountPath = path.join(env.output, `${suffix}-account.zip`); await (await accountDownload).saveAs(accountPath);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'st-stage-offline-e2e-'));
  try {
    await fs.mkdir(path.join(temporary, 'restored')); await fs.writeFile(path.join(temporary, 'restored', 'original.txt'), 'old');
    const options = { archive: accountPath, dataDir: temporary, user: 'restored' }; const preview = await restoreAccount(options); expect(preview.applied).toBe(false);
    const result = await restoreAccount({ ...options, apply: true, serverStopped: true }); expect(readFileSync(path.join(temporary, 'restored', 'chats', imported, 'RestoredChat.jsonl'), 'utf8')).toContain('ZIP_ROUNDTRIP');
    await rollbackAccount({ ...options, rollback: result.backup, apply: true, serverStopped: true }); expect(readFileSync(path.join(temporary, 'restored', 'original.txt'), 'utf8')).toBe('old'); checks.push('native full account ZIP previews/restores/rolls back on a separate stopped synthetic target');
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  await page.locator('.so-app-modal-close').click(); await app(page, 'gallery'); await expect(page.locator('.so-gallery-masonry')).toBeVisible(); await click(page, '素材整理 / 导出迁移包');
  await page.getByLabel('选择要整理的图包').selectOption('asset-test'); await click(page, '扫描图片'); await expect(page.locator('.so-app-modal')).toContainText('扫描完成：1 张重复，2 张可裁透明边缘');
  await page.getByLabel('导出时裁掉完全透明的边缘（显示比例可能变化）').check(); const assetsDownload = page.waitForEvent('download'); await click(page, '下载素材包与迁移清单'); const assetsPath = path.join(env.output, `${suffix}-assets.zip`); await (await assetsDownload).saveAs(assetsPath);
  const assets = await JSZip.loadAsync(readFileSync(assetsPath)), manifest = JSON.parse(await assets.file('asset-map.json').async('string')); expect(manifest.assets).toHaveLength(2); expect(new Set(manifest.assets.map(item => item.path)).size).toBe(1); expect(manifest.assets.every(item => item.trimmed)).toBe(true); checks.push('asset tools crop copies, deduplicate files and preserve both expression names');
  expect(errors).toEqual([]); writeFileSync(path.join(env.output, `${suffix}-backlog-restores.json`), JSON.stringify({ checks, errors }, null, 2));
});

test('backlog: native group branch restores floor variables without changing its parent', async ({ page }, info) => {
  test.setTimeout(180000); const name = `GroupBacklog-${info.project.name}`;
  await page.addInitScript(() => localStorage.setItem('language', 'zh-cn')); await navigate(page);
  const identity = await page.evaluate(async name => {
    const ctx = window.SillyTavern.getContext(), headers = ctx.getRequestHeaders();
    const response = await fetch('/api/characters/create', { method: 'POST', headers, body: JSON.stringify({ ch_name: name, first_mes: '群聊的第一条消息。' }) }); const avatar = await response.text();
    const group = await (await fetch('/api/groups/create', { method: 'POST', headers, body: JSON.stringify({ name, members: [avatar] }) })).json();
    const settings = ctx.extensionSettings.sprite_overlay; settings.showPhone = true; settings.phone = { x: 8, y: 8, open: false }; settings.apps.chronicle = { autoGenerate: false, autoCalendar: false }; settings.apps['wechat-sister'] = { config: { autoMoments: false } }; await (await import('/script.js')).saveSettings();
    return { group: group.id, chat: group.chat_id };
  }, name);
  await navigate(page, true); await settleHostSaves(page);
  await page.evaluate(async ({ group }) => { await (await import('/scripts/group-chats.js')).openGroupById(group); const ctx = window.SillyTavern.getContext(); ctx.chat[0].variables = [{ stat_data: { trust: 2 } }]; ctx.chat[0].extra.st_stage_newvar = { stat_data: { coins: 3 } }; await ctx.saveMetadata(); }, identity);
  await story(page, '章节'); await click(page, '记下当前章节'); await page.getByLabel('章节标题', { exact: true }).fill('群聊章'); await page.getByLabel('章节回顾', { exact: true }).fill('第一幕'); await click(page, '保存章节快照'); await expect(page.locator('.sj-editor')).toBeHidden();
  expect((await journal(page)).storyKey).toBe(`group:${identity.group}::${identity.chat}`);
  await page.evaluate(async () => { const ctx = window.SillyTavern.getContext(); ctx.chat[0].variables = [{ stat_data: { trust: 99 } }]; ctx.chat[0].extra.st_stage_newvar = { stat_data: { coins: 100 } }; await ctx.saveMetadata(); });
  page.once('dialog', dialog => dialog.accept()); await click(page, '从这里创建分支');
  await expect.poll(() => page.evaluate(() => window.SillyTavern.getContext().chatId), { timeout: 30000 }).not.toBe(identity.chat);
  await expect.poll(() => page.evaluate(() => window.SillyTavern.getContext().chat[0].variables[0].stat_data.trust)).toBe(2);
  const branch = await page.evaluate(() => window.SillyTavern.getContext().chatId);
  const parentDisk = readFileSync(path.join(env.data, 'default-user', 'group chats', `${identity.chat}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse);
  const childDisk = readFileSync(path.join(env.data, 'default-user', 'group chats', `${branch}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse);
  expect(parentDisk[1].variables[0].stat_data.trust).toBe(99); expect(childDisk[1].variables[0].stat_data.trust).toBe(2); expect(childDisk[1].extra.st_stage_newvar.stat_data.coins).toBe(3);
  expect(childDisk[0].chat_metadata.st_stage_story_journal.storyKey).toBe(`group:${identity.group}::${branch}`);
  await navigate(page, true); await settleHostSaves(page);
  await expect.poll(() => page.evaluate(async ({ group, branch }) => {
    const groups = await import('/scripts/group-chats.js');
    if (window.SillyTavern.getContext().groupId !== group && !await groups.openGroupById(group)) return false;
    // Opening the group already loads its current branch; do not clear it a second time.
    if (window.SillyTavern.getContext().chatId !== branch) await window.SillyTavern.getContext().openGroupChat(group, branch);
    const current = window.SillyTavern.getContext();
    return current.groupId === group && current.chatId === branch && current.chat[0]?.variables?.[0]?.stat_data?.trust === 2;
  }, { group: identity.group, branch }), { timeout: 30000 }).toBe(true);
  await settleHostSaves(page);
  const reloadedDisk = readFileSync(path.join(env.data, 'default-user', 'group chats', `${branch}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse);
  expect(reloadedDisk[1].variables[0].stat_data.trust).toBe(2);
  expect(reloadedDisk[1].extra.st_stage_newvar.stat_data.coins).toBe(3);
  writeFileSync(path.join(env.output, `${info.project.name}-backlog-group.json`), JSON.stringify({ ...identity, branch, floorVariables: 'readback and reload passed', parentPreserved: true }, null, 2));
});
