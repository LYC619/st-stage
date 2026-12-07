import type { AppHost } from '../../../../core/phone-registry'
import { storyIdentity } from '../shared/chat-metadata'
import { readVerifiedChatMetadata, updateVerifiedChatMetadata } from '../shared/verified-chat-metadata'
import { emitStoryEvent } from '../shared/story-events'
import { JOURNAL_KEY, normalizeJournal, type Journal } from './model'

export function readJournal(host: AppHost): Journal { return normalizeJournal(readVerifiedChatMetadata(JOURNAL_KEY), storyIdentity(host)) }
export function currentJournal(host: AppHost): Journal {
  const journal = readJournal(host)
  return journal.storyKey === storyIdentity(host) ? journal : normalizeJournal(undefined, storyIdentity(host))
}
export async function updateJournal(host: AppHost, mutate: (journal: Journal) => void, expectedRevision?: number): Promise<void> {
  const expected = storyIdentity(host)
  await updateVerifiedChatMetadata(host, expected, JOURNAL_KEY, '故事手帐', () => {
    const raw = readVerifiedChatMetadata(JOURNAL_KEY)
    if (raw != null && (typeof raw !== 'object' || !('v' in raw) || raw.v !== 1)) throw new Error('故事手帐版本无法识别，请更新扩展后重试。')
    const journal = readJournal(host)
    if (journal.storyKey !== expected) throw new Error('这些记录来自原聊天，请先在章节页确认分支继承。')
    if (expectedRevision !== undefined && journal.revision !== expectedRevision) throw new Error('手帐刚刚发生变化，请重新打开这条记录后再保存。')
    mutate(journal); journal.revision++
    if (journal.actions.length > 200 || journal.memories.length > 200 || journal.clues.length > 200 || journal.relationships.length > 200 || journal.scenes.length > 50 || journal.chapters.length > 12) throw new Error('记录已达上限，请导出并清理旧记录后再添加。')
    return journal
  })
  emitStoryEvent({ type: 'journal-updated' })
}
