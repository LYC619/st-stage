import type { AppHost } from '../../../../core/phone-registry'
import { signature, type Evidence } from '../appointments/model'
import { storyIdentity } from './chat-metadata'

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
export function forumEvidence(post: { title: string; text: string; board: string; user: string }): Evidence {
  const key = signature(JSON.stringify([post.board, post.title, post.text, post.user]))
  return { kind: 'forum', key, signature: key, excerpt: `${post.title}：${post.text}`.slice(0, 200) }
}
/** Pinned/heat changes do not change evidence. A replaced post does. */
function forumPosts(host: AppHost) {
  const data = record(host.getSettings().apps?.theater), stories = record(data.stories), story = record(stories[storyIdentity(host)])
  return (Array.isArray(story.forum) ? story.forum : []).flatMap(value => {
    const post = record(value)
    return ['title', 'text', 'board', 'user'].every(key => typeof post[key] === 'string')
      ? [post as { title: string; text: string; board: string; user: string }] : []
  })
}
export function forumSources(host: AppHost): Evidence[] { return forumPosts(host).map(forumEvidence) }
export function forumSourceText(host: AppHost, source: Evidence): string | undefined {
  const post = forumPosts(host).find(post => { const evidence = forumEvidence(post); return evidence.key === source.key && evidence.signature === source.signature })
  return post ? `${post.title}：${post.text}` : undefined
}
