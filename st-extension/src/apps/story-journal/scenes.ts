import type { AppHost } from '../../../../core/phone-registry'
import { getWeChatHostContext } from '../wechat/bridge'
import { currentJournal } from './repository'
import type { Scene } from './model'

export function suggestedScenes(host: AppHost): Scene[] {
  const native = getWeChatHostContext() as { chat?: Array<{ mes?: string }> } | undefined
  const text = (native?.chat || host.getChatContext?.()?.chat || []).slice(-3).map(message => message.mes || '').join('\n').toLocaleLowerCase()
  return currentJournal(host).scenes.filter(scene => scene.keywords.some(word => text.includes(word.toLocaleLowerCase()))).slice(0, 3)
}
export function scenePrompt(host: AppHost): string {
  const data = currentJournal(host), scene = data.scenes.find(row => row.id === data.activeScene)
  return scene ? `【玩家选择的场景演出设定】\n场景：${scene.name}；天气：${scene.weather || '未指定'}；状态：${scene.state || '未指定'}\n这些是演出设定，不代表发生了新的事件；以玩家正文为准。` : ''
}
