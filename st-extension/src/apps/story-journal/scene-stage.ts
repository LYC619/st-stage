import type { AppHost } from '../../../../core/phone-registry'
import { onStoryEvent, requestOpenApp } from '../shared/story-events'
import { currentJournal } from './repository'
import type { Scene } from './model'
import { button, node } from './view-utils'

export function scenePicture(scene: Scene): HTMLElement {
  const picture = node('figure', '', 'sj-scene-picture')
  for (const [url, role] of [[scene.background, 'background'], [scene.portrait, 'portrait']]) {
    if (!url) continue
    const img = node('img'); img.src = url; img.alt = role === 'portrait' ? '场景人物立绘' : '场景背景'; img.className = `sj-scene-${role}`
    img.onerror = () => { img.remove(); picture.append(node('figcaption', `${img.alt}暂时无法加载，可检查图片地址或换一张。`)) }
    picture.append(img)
  }
  picture.append(node('figcaption', [scene.name, scene.weather, scene.state].filter(Boolean).join(' · ')))
  return picture
}
/** A separate stage preserves the host background and the existing sprite overlay. */
export function createSceneStage(host: AppHost) {
  const root = node('aside', '', 'sj-stage'); root.setAttribute('aria-label', '当前剧情场景')
  let shown = '', dismissed = ''
  function render() {
    const data = currentJournal(host), scene = data.scenes.find(row => row.id === data.activeScene), mark = scene ? JSON.stringify(scene) : ''
    if (mark === shown) return
    shown = mark; root.replaceChildren()
    if (!scene || mark === dismissed) { root.remove(); return }
    const details = node('details'); details.append(node('summary', `场景 · ${scene.name}${scene.weather ? ` · ${scene.weather}` : ''}`), scenePicture(scene))
    details.append(button('管理场景', () => requestOpenApp({ appId: 'chronicle', tab: 'story', role: 'scenes' })), button('收起场景提示', () => { dismissed = mark; root.remove() }))
    root.append(details); document.body.append(root)
  }
  const off = onStoryEvent(event => { if (event.type === 'journal-updated') render() })
  const offChat = host.onCharacterChanged(() => { shown = ''; dismissed = ''; root.remove(); render() })
  render(); return { destroy() { off(); offChat(); root.remove() } }
}
