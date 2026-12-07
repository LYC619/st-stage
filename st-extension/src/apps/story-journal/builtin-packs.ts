import type { PlayPack } from './packs'
import { NEWVAR_TEMPLATES } from '../newvar/templates'

export const BUILTIN_PLAYS: PlayPack[] = [
  { format: 'st-stage-play@1', name: '校园日常', description: '从社团、放学后的约定和一份纪念礼物开始。', strictKnowledge: false,
    rules: '按剧情日期推进。约定只代表计划；赴约后由玩家确认共同经历。送出的礼物可以在人物手帐中记为回忆标记。生日与纪念日由玩家填写明确日期。',
    roles: [{ id: 'friend', name: '同窗' }], clues: [],
    scenes: [{ name: '放学后的教室', keywords: ['放学', '教室'], background: '', portrait: '', weather: '晴', state: '可以聊聊今天的课和接下来的安排。' }],
    appointments: [{ title: '放学后一起去社团', when: '放学后', roles: ['friend'], dayOffset: 0 }, { title: '为对方准备一份纪念礼物', when: '纪念日前，日期待确认', roles: ['friend'] }] },
  { format: 'st-stage-play@1', name: '悬疑调查', description: '失约的人、街头传闻与尚未公开的线索。', strictKnowledge: true,
    rules: '线索初始均为待核实传闻。没有经历调查不得自动确认真相。人物只能使用自己已经知道的线索；实际揭露后由玩家更新知情者。失约不证明失踪或死亡。',
    roles: [{ id: 'witness', name: '知情人' }, { id: 'partner', name: '调查搭档' }],
    scenes: [{ name: '旧书店', keywords: ['旧书店', '柜台'], background: '', portrait: '', weather: '小雨', state: '先观察，再决定向谁打听。' }],
    clues: [{ title: '没有署名的纸条', text: '纸条提到一场尚未核实的会面，来源与真实性有待调查。', visibility: 'private', roles: ['partner'] }, { title: '街头传闻', text: '有人说旧书店近日提早关门；只是传闻，原因未知。', visibility: 'public', roles: [] }],
    appointments: [{ title: '向知情人核对消息', when: '约定当天', roles: ['witness', 'partner'], dayOffset: 1 }] },
  { format: 'st-stage-play@1', name: '冒险旅途', description: '同行、营地与分岔路；在重要选择前留下章节。', strictKnowledge: false,
    rules: '旅途中确认的共同经历可以关联纪要。物品是否取得以正文为准。重要选择前保存章节，再从章节建立分支；不要把另一条分支的结果当作现在的经历。',
    roles: [{ id: 'companion', name: '同行者' }],
    scenes: [{ name: '营地', keywords: ['营地', '篝火'], background: '', portrait: '', weather: '晴', state: '休整、交流线索，决定下一段路线。' }, { name: '山口', keywords: ['山口', '岔路'], background: '', portrait: '', weather: '雾', state: '前方路线尚未确认。' }],
    clues: [{ title: '旧地图上的标记', text: '标记可能指向一处补给点，尚未实地确认。', visibility: 'private', roles: ['companion'] }],
    appointments: [{ title: '在营地商量下一段路线', when: '休整时', roles: ['companion'], dayOffset: 0 }] },
]

const templateIds = ['daily', 'mystery-investigation', 'rpg']
const themes = ['daylight', 'tavern', 'parchment'] as const
BUILTIN_PLAYS.forEach((pack, index) => {
  const template = NEWVAR_TEMPLATES.find(row => row.id === templateIds[index])!
  pack.variables = { id: `play-${template.id}`, name: template.name, version: 1, variables: structuredClone(template.variables) }
  pack.appearance = { wallpaper: '', icons: {}, fonts: [], activeFont: '', theme: themes[index] }
})
