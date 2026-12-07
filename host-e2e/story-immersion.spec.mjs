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
async function app(page, id) {
  if (await page.locator('#sprite-overlay-root').isVisible()) await page.locator('.sprite-overlay-close').click();
  if (!await page.locator('.so-phone-shell').isVisible()) await page.locator('.so-phone-fab').click();
  await page.locator('.so-phone-homebtn').click(); await page.locator(`.so-phone-app-icon[data-app-id="${id}"]`).click();
}
async function story(page, tab) {
  await app(page, 'chronicle'); await page.getByRole('tab', { name: '故事', exact: true }).click();
  await page.locator('.sj-nav').getByRole('button', { name: tab, exact: true }).click();
}
const journal = page => page.evaluate(() => window.SillyTavern.getContext().chatMetadata.st_stage_story_journal);
const appointments = page => page.evaluate(() => window.SillyTavern.getContext().chatMetadata.st_stage_appointments);
const choose = (page, name) => page.getByRole('button', { name, exact: true }).click();

test('story immersion: packs, people, knowledge, scenes, extraction and native chapter branches', async ({ page }, info) => {
  test.setTimeout(300000);
  const name = `Immersion ${info.project.name}`, file = `Immersion-${info.project.name}-${'旧城旅人'.repeat(16)}`, requests = [], errors = [], checks = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('language', 'zh-cn'));
  await page.route('**/immersion-model/chat/completions', route => {
    const body = route.request().postDataJSON(); requests.push(body);
    const system = body.messages[0].content;
    let content;
    if (system.includes('提取尚未完成的约定候选')) {
      const input = JSON.parse(body.messages[1].content);
      content = { candidates: [{ title: '明天一起看花', date: '2026-12-07', when: '明天', contactIds: [input.contacts[0].id] }] };
    } else if (system.includes('小剧场')) content = { forum: [{ title: '公开消息', text: '只讨论已经公开的传闻。', board: '街谈', user: '路人', comments: [] }] };
    else content = { messages: [{ type: 'text', content: '记得我们一起看花的事。' }] };
    return route.fulfill({ json: { choices: [{ message: { content: JSON.stringify(content) } }] } });
  });
  await navigate(page);
  await page.evaluate(async name => {
    const ctx = window.SillyTavern.getContext();
    const created = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ ch_name: name, first_mes: 'MAIN_SECRET：明天一起看花。' }) });
    if (!created.ok) throw new Error('Synthetic character creation failed');
    const settings = ctx.extensionSettings.sprite_overlay;
    settings.showPhone = true; settings.phone = { x: 8, y: 8, open: false };
    settings.apps.chronicle = { autoGenerate: false, autoCalendar: false }; settings.apps.theater = { autoGenerate: false };
    const connection = { apiKey: 'synthetic', model: 'test', apiUrl: `${location.origin}/immersion-model/chat/completions` };
    settings.apps['story-ai'] = connection;
    settings.apps['wechat-sister'] = { config: { ...connection, autoMoments: false, profile: { contextMessageCount: 0, includeWorldbook: false } } };
    await (await import('/script.js')).saveSettings();
  }, name);
  await navigate(page, true);
  await page.evaluate(async ({ name, file }) => {
    const ctx = window.SillyTavern.getContext(), id = ctx.characters.findIndex(card => card.name === name);
    await (await import('/script.js')).selectCharacterById(id, { switchMenu: false });
    await window.SillyTavern.getContext().openCharacterChat(file);
    await window.SillyTavern.getContext().saveMetadata();
  }, { name, file });
  const original = await page.evaluate(() => {
    const ctx = window.SillyTavern.getContext(); return { avatar: ctx.characters[ctx.characterId].avatar, messages: ctx.chat.map(message => message.mes) };
  });
  const diskPath = chatName => path.join(env.data, 'default-user', 'chats', original.avatar.replace(/\.[^.]+$/, ''), `${chatName}.jsonl`);
  const disk = chatName => JSON.parse(readFileSync(diskPath(chatName), 'utf8').split('\n')[0]).chat_metadata;

  await story(page, '玩法'); await choose(page, '预览悬疑调查');
  await page.getByLabel('新人物姓名：知情人', { exact: true }).fill('证人甲');
  await page.getByLabel('人物映射：调查搭档', { exact: true }).selectOption({ label: name });
  await page.getByLabel('玩法起始剧情日期（可留空）', { exact: true }).fill('2026-12-06');
  await choose(page, '按预览加入故事'); await expect(page.locator('.sj-feedback')).toContainText('玩法已加入');
  expect((await journal(page)).strictKnowledge).toBe(true); expect((await appointments(page)).items[0].participants).toHaveLength(2);
  checks.push('play pack maps characters and writes group appointment/clues/scenes together');

  await page.locator('.sj-nav').getByRole('button', { name: '人物', exact: true }).click();
  await page.getByLabel('查看人物', { exact: true }).selectOption({ label: name });
  await choose(page, '记一段共同经历'); await page.getByLabel('回忆标题', { exact: true }).fill('一起看花');
  await page.getByLabel('共同经历', { exact: true }).fill('PRIVATE_MEMORY：一起看到第一朵梅花。');
  await page.route('**/api/chats/save', route => route.fulfill({ status: 500, json: { error: 'controlled failure' } }));
  await choose(page, '保存共同经历'); await expect(page.locator('.sj-feedback')).toContainText('未保存到聊天文件');
  await expect(page.getByLabel('共同经历', { exact: true })).toHaveValue('PRIVATE_MEMORY：一起看到第一朵梅花。');
  expect((await journal(page)).memories).toHaveLength(0);
  const toast = page.locator('#toast-container .toast').filter({ hasText: '检查服务器连接' });
  if (await toast.first().isVisible()) await toast.first().click();
  await page.unroute('**/api/chats/save'); await choose(page, '保存共同经历');
  await expect(page.locator('.sj-editor')).toBeHidden();
  await choose(page, '编辑关系与牵挂'); await page.getByLabel('你们现在的关系', { exact: true }).fill('一起赏花的朋友');
  await page.getByLabel('TA 最近在意的事情', { exact: true }).fill('记得带上那本旧书'); await choose(page, '保存关系'); await expect(page.locator('.sj-editor')).toBeHidden();
  await page.screenshot({ path: path.join(env.output, `${info.project.name}-immersion-people.png`) });
  checks.push('memory failure preserves draft; retry and relationship history persist');

  await page.locator('.sj-nav').getByRole('button', { name: '线索', exact: true }).click();
  await choose(page, '记一条线索'); await page.getByLabel('线索标题', { exact: true }).fill('私下的消息');
  await page.getByLabel('线索内容', { exact: true }).fill('PRIVATE_CLUE：旧钥匙藏在花盆下。');
  await page.getByRole('group', { name: '已经知道的人', exact: true }).getByLabel(name, { exact: true }).check();
  await choose(page, '保存线索'); await expect(page.locator('.sj-editor')).toBeHidden();
  await app(page, 'theater'); await page.getByRole('tab', { name: '论坛', exact: true }).click(); await page.getByTitle('只重刷当前频道', { exact: true }).click();
  await expect(page.locator('.th-panel')).toContainText('公开消息');
  const publicRequest = requests.find(request => request.messages[0].content.includes('小剧场'));
  expect(JSON.stringify(publicRequest)).not.toMatch(/PRIVATE_MEMORY|PRIVATE_CLUE|MAIN_SECRET/);
  expect(JSON.stringify(publicRequest)).toContain('街头传闻');
  await story(page, '人物'); await page.getByLabel('查看人物', { exact: true }).selectOption({ label: name }); await choose(page, '去微信聊天');
  await page.locator('#wt-input-text').fill('还记得那天吗？'); await page.locator('#wt-send-btn').click();
  await expect(page.locator('#wt-scroll')).toContainText('记得我们一起看花的事。');
  const privateRequest = requests.find(request => request.messages[0].content.includes('通过微信'));
  expect(JSON.stringify(privateRequest)).toContain('PRIVATE_MEMORY'); expect(JSON.stringify(privateRequest)).toContain('PRIVATE_CLUE'); expect(JSON.stringify(privateRequest)).not.toContain('MAIN_SECRET');
  checks.push('public and private actual AI requests enforce assigned knowledge');

  await story(page, '场景'); await choose(page, '应用场景'); await expect(page.locator('.sj-stage')).toContainText('旧书店');
  await expect.poll(() => page.evaluate(() => window.SillyTavern.getContext().extensionPrompts['st-stage::app:chronicle']?.value || '')).toContain('场景演出设定');
  await choose(page, '停止场景演出'); await expect(page.locator('.sj-stage')).toHaveCount(0);
  checks.push('scene application and restoration update stage and injection');

  await page.getByRole('tab', { name: '日历', exact: true }).click(); await choose(page, '记个约定');
  await page.getByLabel('记录来源', { exact: true }).selectOption({ index: 1 }); await choose(page, '从来源提取约定');
  await choose(page, '明天一起看花'); await expect(page.getByLabel('约定内容', { exact: true })).toHaveValue('明天一起看花');
  await choose(page, '保存约定'); await expect(page.locator('.ap-feedback')).toHaveText('约定已记下。');
  checks.push('AI extraction is previewed and only becomes an appointment after confirmation');

  await page.getByRole('tab', { name: '故事', exact: true }).click(); await page.locator('.sj-nav').getByRole('button', { name: '章节', exact: true }).click();
  await choose(page, '记下当前章节'); await page.getByLabel('章节标题', { exact: true }).fill('花与旧书'); await page.getByLabel('章节回顾', { exact: true }).fill('一起看花，留下线索，约好明天再见。');
  await choose(page, '保存章节快照'); await expect(page.locator('.sj-editor')).toBeHidden();
  expect(disk(file).st_stage_story_journal.chapters).toHaveLength(1);
  const parentJournal = structuredClone(disk(file).st_stage_story_journal);
  page.once('dialog', dialog => dialog.accept()); await choose(page, '从这里创建分支');
  await expect.poll(() => page.evaluate(() => window.SillyTavern.getContext().chatId), { timeout: 45000 }).not.toBe(file);
  const branch = await page.evaluate(() => window.SillyTavern.getContext().chatId);
  await expect.poll(async () => (await journal(page))?.storyKey?.endsWith(`::${branch}`), { timeout: 45000 }).toBe(true);
  expect(disk(branch).st_stage_story_journal.memories).toHaveLength(1); expect(disk(branch).st_stage_appointments.autoLetters).toBe(false);
  await navigate(page, true);
  // Fresh ST profiles reload to the welcome screen; explicitly reopen the saved branch.
  await page.evaluate(async ({ name, branch }) => {
    const id = window.SillyTavern.getContext().characters.findIndex(card => card.name === name);
    await (await import('/script.js')).selectCharacterById(id, { switchMenu: false });
    await window.SillyTavern.getContext().openCharacterChat(branch);
  }, { name, branch });
  expect(await page.evaluate(() => window.SillyTavern.getContext().chatId)).toBe(branch);
  await story(page, '人物'); await page.getByLabel('查看人物', { exact: true }).selectOption({ label: name });
  await expect(page.locator('.sj-list')).toContainText('PRIVATE_MEMORY');
  expect(await page.evaluate(() => window.SillyTavern.getContext().chat.map(message => message.mes))).toEqual(original.messages);
  expect(disk(file).st_stage_story_journal.storyKey).not.toBe((await journal(page)).storyKey);
  expect(disk(file).st_stage_story_journal).toEqual(parentJournal);
  checks.push('native branch restores exact chapter snapshot and survives reload without changing parent');
  const inherited = await journal(page), witnessId = `story:${encodeURIComponent(inherited.storyKey)}:${encodeURIComponent('证人甲')}`;
  expect(witnessId.length).toBeGreaterThan(500);
  expect(inherited.people.find(person => person.name === '证人甲')?.id).toBe(witnessId);
  expect((await appointments(page)).items[0].contactId).toBe(witnessId);
  await page.getByLabel('查看人物', { exact: true }).selectOption({ label: '证人甲' });
  await expect(page.locator('.sj-list')).toContainText('向知情人核对消息');
  await page.screenshot({ path: path.join(env.output, `${info.project.name}-immersion-branch.png`) });
  await choose(page, '去微信聊天');
  await expect(page.locator('#wt-appointment-memories')).toContainText('向知情人核对消息');
  checks.push('long Chinese chat identity survives NPC remapping and opens the inherited WeChat contact');
  expect(errors).toEqual([]);
  writeFileSync(path.join(env.output, `${info.project.name}-story-immersion.json`), JSON.stringify({ checks, requestCount: requests.length, branch, parentUnchanged: true, errors }, null, 2));
});
