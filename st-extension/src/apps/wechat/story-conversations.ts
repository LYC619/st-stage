import type { Conversation, WeChatAppData } from './types'

export function conversationsForStory(data: WeChatAppData, storyKey = ''): Array<[string, Conversation]> {
  const entries = Object.entries(data.conversations ?? {}).filter(([, conv]) => !conv.storyKey || conv.storyKey === storyKey)
  const shadowed = new Set(entries.flatMap(([, conv]) => conv.storyKey === storyKey && conv.inheritedFrom ? [conv.inheritedFrom] : []))
  return entries.filter(([key]) => !shadowed.has(key))
}

export function inheritedConversation(data: WeChatAppData, contactId: string, storyKey: string) {
  return conversationsForStory(data, storyKey).find(([, conv]) => conv.storyKey === storyKey && conv.contactId === contactId && conv.conversationType !== 'group')?.[1]
}
