import type { PhoneAppContext } from '../../../../core/phone-registry'
import { onStoryEvent } from '../shared/story-events'
import { storyIdentity } from '../shared/chat-metadata'
import { readJournal } from './repository'
import { createPeopleView } from './people-view'
import { createCluesView } from './clues-view'
import { createScenesView } from './scenes-view'
import { createChaptersView } from './chapters-view'
import { createPacksView } from './packs-view'
import { createActionsView } from './actions-view'
import { node, type JournalView } from './view-utils'

export function createJournalView(ctx: PhoneAppContext, initial = 'people', contact = '', clue = '') {
  const root = node('section', '', 'sj-root'), nav = node('nav', '', 'sj-nav'), panel = node('div')
  nav.setAttribute('aria-label', '故事手帐分类')
  const factories: Array<[string, string, () => JournalView]> = [['people', '人物', () => createPeopleView(ctx, contact)], ['clues', '线索', () => createCluesView(ctx)], ['actions', '待办', () => createActionsView(ctx, contact, clue)], ['scenes', '场景', () => createScenesView(ctx)], ['chapters', '章节', () => createChaptersView(ctx)], ['packs', '玩法', () => createPacksView(ctx)]]
  let selected = factories.some(([id]) => id === initial) ? initial : 'people', view: JournalView | undefined, alive = true
  const buttons = factories.map(([id, label]) => {
    const button = node('button', label); button.type = 'button'; button.onclick = () => { selected = id; mount() }; nav.append(button); return button
  })
  root.append(nav, panel)
  function mount() {
    if (!alive) return
    const foreign = readJournal(ctx).storyKey !== storyIdentity(ctx)
    if (foreign) selected = 'chapters'
    factories.forEach(([id], index) => { buttons[index].setAttribute('aria-current', id === selected ? 'page' : 'false'); buttons[index].disabled = foreign && id !== 'chapters' })
    view?.destroy(); view = factories.find(([id]) => id === selected)![2](); panel.replaceChildren(view.root)
  }
  const off = onStoryEvent(event => {
    if (!alive || !['journal-updated', 'appointments-updated', 'story-date-changed', 'story-state-updated'].includes(event.type)) return
    const foreign = readJournal(ctx).storyKey !== storyIdentity(ctx)
    factories.forEach(([id], index) => { buttons[index].disabled = foreign && id !== 'chapters' })
    view?.render()
  })
  const offChat = ctx.onCharacterChanged(mount)
  const offMessage = ctx.onMessageReceived(() => { if (selected === 'scenes') view?.render() })
  mount(); return { root, destroy() { alive = false; view?.destroy(); off(); offChat(); offMessage(); root.remove() } }
}
