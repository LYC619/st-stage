// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { installMentions, mentionQuery } from './mentions'
import { defaultContactState, replyMembers } from './groups'
import type { Group } from './types'
it.each(['Alice', 'all', '所有人'])('selects only the chosen identity for ambiguous or reserved name %s', name => {
  const wrapper = document.createElement('div'), input = document.createElement('input'); wrapper.append(input); document.body.append(wrapper)
  const members = [{ id: 'avatar:first.png', name }, { id: 'avatar:second.png', name }]
  const mentions = installMentions(input, () => members, () => {})
  input.value = `@${name}`; input.setSelectionRange(input.value.length, input.value.length); input.dispatchEvent(new Event('input'))
  const options = [...wrapper.querySelectorAll<HTMLButtonElement>('[role=option]')]
  expect(options.at(-1)!.textContent).toContain('avatar:second.png')
  options.at(-1)!.click()
  const group: Group = { conversationType: 'group', memberIds: members.map(member => member.id), title: 'test', characterName: 'test', state: defaultContactState(), memberStates: {}, messages: [], currentDay: 1 }
  expect(replyMembers({ config: {}, contacts: Object.fromEntries(members.map(member => [member.id, member])) }, group, input.value).map(member => member.id)).toEqual(['avatar:second.png'])
  expect(input.selectionStart).toBe(input.value.length)
  mentions.destroy(); wrapper.remove()
})
it('recognizes a name query without matching an email address', () => {
  expect(mentionQuery('mail@example', 12)).toBeUndefined()
  expect(mentionQuery('你好 @小', 5)).toEqual({ start: 3, end: 5, query: '小' })
})
it('selects from the keyboard without sending and ignores IME confirmation', () => {
  const wrapper = document.createElement('div'), input = document.createElement('input'); wrapper.append(input); document.body.append(wrapper)
  const changed = vi.fn(), send = vi.fn(), mentions = installMentions(input, () => [{ id: 'one', name: '小雨' }], changed)
  input.addEventListener('keydown', event => { if (event.key === 'Enter') send() })
  input.value = '你好 @小'; input.setSelectionRange(5, 5); input.dispatchEvent(new Event('input'))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  expect(input.value).toBe('你好 @小雨 '); expect(send).not.toHaveBeenCalled(); expect(changed).toHaveBeenCalledOnce()
  input.value = '@'; input.dispatchEvent(new Event('compositionstart')); input.dispatchEvent(new Event('input'))
  expect(wrapper.querySelector<HTMLElement>('[role=listbox]')!.hidden).toBe(true)
  input.dispatchEvent(new Event('compositionend')); expect(wrapper.querySelector<HTMLElement>('[role=listbox]')!.hidden).toBe(false)
  mentions.destroy(); wrapper.remove()
})
