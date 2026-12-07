import type { AppHost } from '../../../../core/phone-registry'
import { evidenceValid } from '../appointments/repository'
import { forumEvidence } from '../shared/forum-evidence'
import { safeRandomId } from '../shared/safe-runtime'
import type { ForumPost } from '../theater/types'
import { updateJournal } from './repository'

export async function importForumRumor(host: AppHost, post: ForumPost) {
  const source = forumEvidence(post)
  await updateJournal(host, journal => {
    if (!evidenceValid(host, source)) throw new Error('这篇帖子已经刷新或删除，请从当前论坛重新选择。')
    if (journal.clues.some(row => row.source?.kind === 'forum' && row.source.key === source.key)) throw new Error('这篇帖子已经记入线索，可在故事手帐中修订。')
    journal.clues.push({ id: safeRandomId(), title: post.title.slice(0, 200), text: post.text.slice(0, 2000), status: 'rumor',
      visibility: 'private', knowers: [], source })
  })
}
