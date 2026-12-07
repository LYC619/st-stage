import type { AppHost } from '../../../../core/phone-registry'
import { stableCharacterKey } from '../../../../core/character-identity'
import { contactBelongsToStory, hasContactIdentity } from '../wechat/contact-identity'
import type { Contact, WeChatAppData } from '../wechat/types'
import { storyIdentity } from '../shared/chat-metadata'
import { readVerifiedChatMetadata } from '../shared/verified-chat-metadata'
import { createStoryContact, storyContactId } from '../wechat/contact-identity'
import { JOURNAL_KEY, normalizeJournal } from '../story-journal/model'
import { getWeChatHostContext } from '../wechat/bridge'

export function appointmentContacts(host: AppHost): Contact[] {
  const data = host.getSettings().apps['wechat-sister'] as WeChatAppData | undefined
  const contacts = Object.values(data?.contacts ?? {}).filter(contact => hasContactIdentity(contact) && contactBelongsToStory(contact, storyIdentity(host)))
  const journal = normalizeJournal(readVerifiedChatMetadata(JOURNAL_KEY), storyIdentity(host))
  if (journal.storyKey === storyIdentity(host)) for (const person of journal.people) {
    if (person.id === storyContactId(journal.storyKey, person.name) && !contacts.some(contact => contact.id === person.id)) contacts.push(createStoryContact(journal.storyKey, person.name))
  }
  const card = host.getCharacterCard?.(), id = stableCharacterKey(card)
  if (id && card?.name && !contacts.some(contact => contact.id === id)) contacts.unshift({ id, name: card.name, card, kind: 'character' })
  const native = getWeChatHostContext() as { groupId?: string | number; groups?: Array<{ id: string | number; members?: string[] }>; characters?: Array<{ avatar?: string; name?: string }> } | undefined
  const members = native?.groups?.find(group => String(group.id) === String(native.groupId))?.members ?? []
  for (const avatar of members) {
    const card = native?.characters?.find(card => card.avatar === avatar), id = stableCharacterKey(card)
    if (id && card?.name && !contacts.some(contact => contact.id === id)) contacts.push({ id, name: card.name, card, kind: 'character' })
  }
  return contacts
}
