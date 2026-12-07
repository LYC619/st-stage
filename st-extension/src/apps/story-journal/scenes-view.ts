import type { PhoneAppContext } from '../../../../core/phone-registry'
import { safeRandomId } from '../shared/safe-runtime'
import { getActivePacks } from '../../../../core/sprite-store'
import { readAppointments } from '../appointments/repository'
import { validDate } from '../appointments/model'
import { isStorySwitchedError } from '../shared/chat-metadata'
import { imageUrl, type Scene } from './model'
import { readJournal, updateJournal } from './repository'
import { scenePicture } from './scene-stage'
import { sceneFacts } from './scene-automation'
import { matchesScene } from './scene-conditions'
import { button, createViewSession, field, node, select } from './view-utils'

export function createScenesView(ctx: PhoneAppContext) {
  const view = createViewSession(ctx)
  let revision = 0
  view.tools.append(button('布置一个场景', () => edit()))
  function edit(original?: Scene) {
    const before = readJournal(ctx), name = field('场景名称', original?.name), keywords = field('触发词（逗号分隔）', original?.keywords.join('、'))
    const background = field('背景图片地址', original?.background), portrait = field('人物立绘地址', original?.portrait), weather = field('场景天气', original?.weather), state = field('场景状态', original?.state, true)
    const from = field('开始剧情日期（可留空）', original?.condition?.from), to = field('结束剧情日期（可留空）', original?.condition?.to)
    const start = field('开始时刻 HH:mm（可留空）', original?.condition?.start), end = field('结束时刻 HH:mm（可留空）', original?.condition?.end)
    const events: Array<[string, string]> = [['', '不要求事件'], ...before.actions.map(row => [`action:${row.id}`, `待办已确认：${row.title}`] as [string, string]),
      ...readAppointments(ctx).items.map(row => [`appointment:${row.id}`, `约定已完成：${row.title}`] as [string, string]), ...before.clues.map(row => [`clue:${row.id}`, `线索已证实：${row.title}`] as [string, string])]
    const prior = original?.condition?.event ? `${original.condition.event}:${original.condition.target}` : ''
    if (prior && !events.some(([key]) => key === prior)) events.push([prior, '原事件已移除（不会触发）'])
    const event = select('需要已经发生的事', events, prior)
    const assets = getActivePacks(ctx.getSettings(), ctx.getCharacterName()).flatMap(pack => pack.sprites.map(sprite => ({ label: `${pack.name} / ${sprite.tag}`, url: sprite.url })))
    const asset = select('从当前图库选择', [['', '选择一张已有图片'], ...assets.map((item, i): [string, string] => [String(i), item.label])])
    const preview = node('div')
    const draft = (): Scene => ({ id: original?.id || safeRandomId(), name: name.input.value.trim().slice(0, 100), keywords: keywords.input.value.split(/[、,，]/).map(value => value.trim()).filter(Boolean).slice(0, 12),
      background: background.input.value.trim(), portrait: portrait.input.value.trim(), weather: weather.input.value.trim().slice(0, 100), state: state.input.value.trim().slice(0, 500),
      condition: { from: from.input.value.trim(), to: to.input.value.trim(), start: start.input.value.trim(), end: end.input.value.trim(),
        event: event.input.value.split(':')[0] as '' | 'action' | 'appointment' | 'clue', target: event.input.value.slice(event.input.value.indexOf(':') + 1) } })
    view.edit(name.box, keywords.box, from.box, to.box, start.box, end.box, event.box, node('p', '所填条件需同时满足；触发词命中任意一个即可。日期用 YYYY-MM-DD，跨午夜时段可写 22:00 到 05:00。时刻读取剧情状态中的“时”和“分”，未记录时不会猜测。'), asset.box,
      button('用作背景', () => { if (asset.input.value !== '') background.input.value = assets[Number(asset.input.value)].url }),
      button('用作立绘', () => { if (asset.input.value !== '') portrait.input.value = assets[Number(asset.input.value)].url }),
      background.box, portrait.box, weather.box, state.box, node('p', '支持酒馆图片路径或 HTTP(S) 图片地址。默认只给出建议；可在场景页开启自动切换。'),
      button('预览场景', () => { const scene = draft(); if ((scene.background && !imageUrl(scene.background)) || (scene.portrait && !imageUrl(scene.portrait))) { view.feedback.textContent = '请使用有效的图片地址。'; return } preview.replaceChildren(scenePicture(scene)) }), preview,
      button('保存场景', () => {
        const scene = draft()
        if (!scene.name || (scene.background && !imageUrl(scene.background)) || (scene.portrait && !imageUrl(scene.portrait))) { view.feedback.textContent = '请填写场景名称，并检查图片地址。'; return }
        const condition = scene.condition!
        if ([condition.from, condition.to].some(day => day && !validDate(day)) || condition.from && condition.to && condition.from > condition.to
          || [condition.start, condition.end].some(clock => clock && !/^([01]\d|2[0-3]):[0-5]\d$/.test(clock))) { view.feedback.textContent = '请检查日期范围和时刻格式。'; return }
        void view.run(() => updateJournal(ctx, data => { data.scenes = [...data.scenes.filter(row => row.id !== scene.id), scene]; data.sceneAutomationMark = '' }, before.revision)).then(ok => { if (ok) { view.close(); render() } })
      }), button('取消编辑', () => view.close()))
  }
  function render() {
    if (!view.valid()) return
    const data = readJournal(ctx), token = ++revision
    view.list.replaceChildren(node('p', '应用场景后，背景、立绘、天气与状态会一起显示在场景舞台，并作为演出设定提供给主聊天。'))
    const mode = select('场景切换方式', [['suggest', '只建议，由我选择'], ['auto', '满足条件时自动切换'], ['off', '暂停条件判断']], data.sceneAutomation)
    mode.input.onchange = () => {
      const selected = mode.input.value as typeof data.sceneAutomation
      void view.run(() => updateJournal(ctx, next => { next.sceneAutomation = selected; next.sceneAutomationMark = '' }, data.revision)).then(ok => { if (ok) render() })
    }
    view.list.append(mode.box, node('p', '自动模式仅在一个场景满足条件时切换；多个场景同时满足时由你选择。手动应用、恢复或停止演出会暂停自动切换。'))
    if (data.activeScene) view.list.append(button('恢复上一个场景', () => {
      void view.run(() => updateJournal(ctx, next => { const current = next.activeScene; next.activeScene = next.previousScene; next.previousScene = current; next.sceneAutomation = 'suggest'; next.sceneAutomationMark = '' }, data.revision)).then(ok => { if (ok) render() })
    }), button('停止场景演出', () => {
      void view.run(() => updateJournal(ctx, next => { next.previousScene = next.activeScene; next.activeScene = ''; next.sceneAutomation = 'off'; next.sceneAutomationMark = '' }, data.revision)).then(ok => { if (ok) render() })
    }))
    else if (data.previousScene) view.list.append(button('恢复场景演出', () => {
      void view.run(() => updateJournal(ctx, next => { next.activeScene = next.previousScene; next.sceneAutomation = 'suggest'; next.sceneAutomationMark = '' }, data.revision)).then(ok => { if (ok) render() })
    }))
    if (!data.scenes.length) view.list.append(node('p', '可以先从常去的地点开始，绑定一张背景和角色立绘。'))
    for (const scene of data.scenes) {
      const card = node('article', '', 'sj-card')
      const title = node('strong', `${data.activeScene === scene.id ? '正在演出 · ' : ''}${scene.name}`); title.dataset.scene = scene.id
      card.append(title, node('p', [scene.weather, scene.state, scene.keywords.join('、'), scene.condition?.from, scene.condition?.to, scene.condition?.start, scene.condition?.end, scene.condition?.event ? '含已确认事件条件' : ''].filter(Boolean).join(' · ')),
        button('应用场景', () => {
          void view.run(() => updateJournal(ctx, next => { if (next.activeScene !== scene.id) { next.previousScene = next.activeScene; next.activeScene = scene.id }; next.sceneAutomation = 'suggest'; next.sceneAutomationMark = '' }, data.revision), '场景已应用，可展开屏幕上的场景提示查看。').then(ok => { if (ok) render() })
        }), button('修改场景', () => edit(scene)), button('删除场景', () => {
          if (window.confirm('删除这个场景配置？')) void view.run(() => updateJournal(ctx, next => {
            next.scenes = next.scenes.filter(row => row.id !== scene.id)
            if (next.activeScene === scene.id) next.activeScene = ''
            if (next.previousScene === scene.id) next.previousScene = ''
          }, data.revision)).then(ok => { if (ok) render() })
        })); view.list.append(card)
    }
    if (data.sceneAutomation !== 'off') void sceneFacts(ctx).then(facts => {
      if (!view.valid() || token !== revision || facts.journal.revision !== data.revision) return
      for (const title of view.list.querySelectorAll<HTMLElement>('[data-scene]')) {
        const scene = data.scenes.find(scene => scene.id === title.dataset.scene)!
        title.textContent = `${data.activeScene === scene.id ? '正在演出 · ' : matchesScene(scene, facts) ? '当前剧情建议 · ' : ''}${scene.name}`
      }
    }).catch(error => {
      if (view.valid() && token === revision && !isStorySwitchedError(error)) { console.warn('[st-stage] 场景条件读取失败', error); view.feedback.textContent = `暂时无法检查场景条件：${(error as Error).message}` }
    })
  }
  render(); return { root: view.root, render, destroy: view.destroy }
}
