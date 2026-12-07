import type { PhoneAppContext } from '../../../../core/phone-registry'
import { appointmentContacts } from '../appointments/contacts'
import { getActivePacks } from '../../../../core/sprite-store'
import { BUILTIN_PLAYS } from './builtin-packs'
import { readJournal, updateJournal } from './repository'
import { exportPlayPack, parsePlayPack, type PackBinding, type PlayPack } from './packs'
import { normalizeNewvarData } from '../newvar/config'
import { readAppearance } from '../appearance/pack'
import { installPlayPack } from './pack-install'
import { variableConflicts, type PlayExtraChoice } from './pack-options'
import { readAttachmentRestore, undoChapterAttachments } from './chapter-restore'
import { storyIdentity } from '../shared/chat-metadata'
import { button, createViewSession, field, node, select } from './view-utils'

export function createPacksView(ctx: PhoneAppContext) {
  const view = createViewSession(ctx), file = node('input'); file.type = 'file'; file.accept = '.json,application/json'; file.setAttribute('aria-label', '导入故事玩法包')
  const fileBox = node('label', '导入故事玩法包'); fileBox.append(file)
  file.onchange = () => {
    const selected = file.files?.[0]
    if (!selected) return
    void view.run(async () => {
      if (selected.size > 512000) throw new Error('玩法包超过 512 KB。')
      const content = await selected.text()
      let raw: unknown
      try { raw = JSON.parse(content) } catch { throw new Error('文件不是有效的 JSON 玩法包。') }
      const pack = parsePlayPack(raw)
      if (view.valid()) preview(pack)
    }, '已读取玩法包，请核对下面的内容与人物映射。')
  }
  view.tools.append(fileBox, button('导出当前玩法配置', () => {
    void view.run(async () => {
      const pack = exportPlayPack(ctx, '我的故事玩法'), box = node('div')
      box.append(node('p', `将导出 ${pack.roles.length} 位人物槽位、${pack.appointments.length} 条待办约定、${pack.clues.length} 条线索和 ${pack.scenes.length} 个场景。包含这些条目的文字；不包含聊天正文、私聊记录、章节快照或密钥。`))
      for (const clue of pack.clues) box.append(node('p', `线索：${clue.title} · ${clue.text}`))
      for (const item of pack.appointments) box.append(node('p', `约定：${item.title}`))
      const name = field('玩法包名称', pack.name)
      const variables = node('input'), appearance = node('input'); variables.type = appearance.type = 'checkbox'
      const variableLabel = node('label', '附带当前变量方案（只含定义与默认值）'), appearanceLabel = node('label', '附带当前手机外观')
      variableLabel.prepend(variables); appearanceLabel.prepend(appearance)
      const extraPreview = node('div')
      const previewExtra = () => {
        pack.variables = variables.checked ? normalizeNewvarData(ctx.getSettings().apps.newvar).schema : undefined
        pack.appearance = appearance.checked ? readAppearance(ctx.getSettings().apps.appearance) : undefined
        extraPreview.replaceChildren()
        for (const row of pack.variables?.variables ?? []) extraPreview.append(node('p', `${row.key} · ${row.type} · 默认值 ${JSON.stringify(row.default)}`))
        if (pack.appearance) extraPreview.append(node('p', `外观：${JSON.stringify(pack.appearance)}`))
      }
      variables.onchange = appearance.onchange = previewExtra
      view.edit(name.box, box, variableLabel, appearanceLabel, extraPreview,
        node('p', '导出前请检查默认值和图片地址是否适合分享。场景日期／时段保留，依赖本故事事件的条件需在导入后重新关联。'), button('下载玩法包', () => {
        void view.run(async () => {
          pack.name = name.input.value.trim().slice(0, 100) || pack.name
          const validated = parsePlayPack(pack)
          const url = URL.createObjectURL(new Blob([JSON.stringify(validated, null, 2)], { type: 'application/json' }))
          const link = node('a'); link.href = url; link.download = 'st-stage-play.json'
          document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
        }, '已交给浏览器下载。')
      }), button('取消导出', () => view.close()))
    }, '请核对导出内容。')
  }))
  function preview(original: PlayPack) {
    const pack = structuredClone(original), contacts = appointmentContacts(ctx), bindings: Array<{ role: string; select: HTMLSelectElement; name: HTMLInputElement | HTMLTextAreaElement }> = []
    const mapping = node('div', '', 'sj-form'), date = field('玩法起始剧情日期（可留空）'), strict = node('input'); strict.type = 'checkbox'; strict.checked = pack.strictKnowledge
    const strictLabel = node('label', '按人物知情范围生成内容'); strictLabel.prepend(strict)
    for (const role of pack.roles) {
      const chosen = select(`人物映射：${role.name}`, [['', '在当前故事中新建人物'], ...contacts.map(person => [person.id, person.name] as [string, string])], pack.roles.length === 1 ? contacts[0]?.id || '' : '')
      const name = field(`新人物姓名：${role.name}`, role.name)
      name.box.hidden = chosen.input.value !== ''; chosen.input.onchange = () => { name.box.hidden = chosen.input.value !== '' }
      mapping.append(chosen.box, name.box); bindings.push({ role: role.id, select: chosen.input, name: name.input })
    }
    const assets = getActivePacks(ctx.getSettings(), ctx.getCharacterName()).flatMap(item => item.sprites.map(sprite => ({ name: `${item.name} / ${sprite.tag}`, url: sprite.url })))
    const pictures = pack.scenes.map((scene, index) => {
      const details = node('details'); details.append(node('summary', `场景素材：${scene.name}`))
      const background = field(`背景：${scene.name}`, scene.background), portrait = field(`立绘：${scene.name}`, scene.portrait)
      const asset = select(`图库素材：${scene.name}`, [['', '选择已有图片'], ...assets.map((asset, i): [string, string] => [String(i), asset.name])])
      details.append(asset.box, button('选为此场景背景', () => { if (asset.input.value !== '') background.input.value = assets[Number(asset.input.value)].url }), button('选为此场景立绘', () => { if (asset.input.value !== '') portrait.input.value = assets[Number(asset.input.value)].url }), background.box, portrait.box)
      mapping.append(details); return { index, background: background.input, portrait: portrait.input }
    })
    const contents = node('div')
    for (const clue of pack.clues) contents.append(node('p', `待核实线索 · ${clue.title}：${clue.text}（${clue.visibility === 'public' ? '公开传闻' : '指定人物知道'}）`))
    for (const item of pack.appointments) contents.append(node('p', `待确认约定 · ${item.title} · ${item.dayOffset !== undefined ? `起始日期后 ${item.dayOffset} 天` : item.when || '日期待定'}`))
    const rules = field('玩法规则', pack.rules, true)
    const account = ctx.getSettings().apps, expected = { newvar: JSON.stringify(account.newvar), appearance: JSON.stringify(account.appearance) }
    const variableMode = select('变量模板如何加入', [['skip', '不导入变量'], ['template', '存入模板库'], ['merge', '合并到当前方案'], ['replace', '替换当前方案']], pack.variables ? 'template' : 'skip')
    const conflictMode = select('同名或父子路径冲突时', [['keep', '保留当前定义'], ['replace', '使用包内定义']], 'keep')
    variableMode.box.hidden = conflictMode.box.hidden = !pack.variables
    const useAppearance = node('input'); useAppearance.type = 'checkbox'
    const lookLabel = node('label', '应用包内手机外观（替换账户当前外观）'); lookLabel.prepend(useAppearance); lookLabel.hidden = !pack.appearance
    if (pack.variables) {
      contents.append(node('p', `变量模板：${pack.variables.name}；${pack.variables.variables.length} 个定义。合并或替换后自动解析先关闭；存入模板库不改变当前方案。`))
      const conflicts = variableConflicts(normalizeNewvarData(account.newvar), pack.variables)
      contents.append(node('p', conflicts.length ? `冲突路径：${conflicts.join('、')}` : '与当前方案没有路径冲突。'))
      const definitions = node('details'); definitions.append(node('summary', '查看变量定义与默认值'))
      for (const row of pack.variables.variables) definitions.append(node('p', `${row.key} · ${row.type} · ${JSON.stringify(row.default)} · ${row.description}`))
      contents.append(definitions)
    }
    if (pack.appearance) contents.append(node('p', `包内外观：${pack.appearance.theme || 'midnight'}；壁纸 ${pack.appearance.wallpaper || '无'}；字体 ${pack.appearance.fonts.length} 款。`))
    view.edit(node('h4', pack.name), node('p', pack.description), contents, mapping, date.box, strictLabel, rules.box, variableMode.box, conflictMode.box, lookLabel,
      node('p', '加入后可逐条修改。新约定的提醒默认关闭，线索先作为传闻；不会自动建立已发生的回忆或应用场景。'),
      button('按预览加入故事', () => {
        void view.run(async () => {
          const chosen: Record<string, PackBinding> = Object.fromEntries(bindings.map(binding => [binding.role, { contactId: binding.select.value, name: binding.name.value.trim() }]))
          pack.rules = rules.input.value.trim(); pack.strictKnowledge = strict.checked
          for (const picture of pictures) { pack.scenes[picture.index].background = picture.background.value.trim(); pack.scenes[picture.index].portrait = picture.portrait.value.trim() }
          const choice: PlayExtraChoice = { variables: variableMode.input.value as PlayExtraChoice['variables'], conflicts: conflictMode.input.value as PlayExtraChoice['conflicts'], appearance: useAppearance.checked }
          await installPlayPack(ctx, parsePlayPack(pack), chosen, date.input.value.trim(), choice, expected)
        }, '玩法已加入，人物、线索、场景和约定均可继续编辑。').then(ok => { if (ok) { view.close(); render() } })
      }), button('取消导入', () => view.close()))
  }
  function render() {
    if (!view.valid()) return
    view.list.replaceChildren(node('h4', '选择一个故事起点'))
    const restored = readAttachmentRestore()
    if (restored?.story === storyIdentity(ctx) && restored.chapterId.startsWith('play:')) {
      view.list.append(node('p', restored.status === 'pending' ? '上次玩法的附属配置尚未确认完成，请用原包和原人物映射重新预览后继续。' : restored.status === 'done' ? '上次玩法附属配置已保存；可撤销变量／外观变更，已加入的故事条目保留。' : restored.status === 'undoing' ? '上次撤销尚未核对完成，请重试撤销。' : '上次玩法附属配置已撤销。'))
      if (restored.status === 'done' || restored.status === 'undoing') view.list.append(button('撤销上次玩法的变量／外观变更', () => {
        void view.run(() => undoChapterAttachments(ctx), '已撤销变量／外观变更。').then(ok => { if (ok) render() })
      }))
    }
    for (const pack of BUILTIN_PLAYS) {
      const card = node('article', '', 'sj-card'); card.append(node('strong', pack.name), node('p', pack.description), button(`预览${pack.name}`, () => preview(pack))); view.list.append(card)
    }
    const data = readJournal(ctx), rules = field('当前玩法规则', data.rules, true)
    view.list.append(node('h4', '当前故事的玩法约束'), node('p', '规则会提供给人物与公共内容生成，说明怎么玩，不代表故事已经发生。'), rules.box,
      button('保存玩法规则', () => {
        const value = rules.input.value.trim()
        void view.run(() => updateJournal(ctx, next => { next.rules = value }, data.revision)).then(ok => { if (ok) render() })
      }))
  }
  render(); return { root: view.root, render, destroy: view.destroy }
}
