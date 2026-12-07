import { mentionToken } from './groups'
export interface MentionCandidate { id: string; name: string }
export function mentionQuery(value: string, cursor: number) {
  const prefix = value.slice(0, cursor), match = /(?:^|\s)@([^@\r\n]{0,60})$/.exec(prefix)
  return match ? { start: cursor - match[1].length - 1, end: cursor, query: match[1] } : undefined
}
export function installMentions(input: HTMLInputElement, getMembers: () => MentionCandidate[], changed: () => void) {
  const list = document.createElement('div'); list.className = 'wt-mention-suggestions'; list.id = 'wt-inline-mentions'; list.hidden = true
  list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', '选择提及的群成员'); input.parentElement!.prepend(list)
  input.setAttribute('aria-controls', list.id); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-expanded', 'false')
  let candidates: MentionCandidate[] = [], selected = 0, composing = false
  const needsIdentity = (candidate: MentionCandidate) => candidate.id !== '*' &&
    (['all', '所有人'].includes(candidate.name) || getMembers().filter(member => member.name === candidate.name).length > 1)
  function close() { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); candidates = [] }
  function highlight() {
    [...list.children].forEach((option, index) => option.setAttribute('aria-selected', String(index === selected)))
    input.setAttribute('aria-activedescendant', `${list.id}-${selected}`)
  }
  function choose(index: number) {
    const query = mentionQuery(input.value, input.selectionStart ?? input.value.length), candidate = candidates[index]
    if (!query || !candidate) return
    const token = needsIdentity(candidate) ? mentionToken(candidate) : `@${candidate.name}`
    const next = `${input.value.slice(0, query.start)}${token} ${input.value.slice(query.end)}`
    if (next.length > input.maxLength && input.maxLength > 0) return
    const cursor = query.start + token.length + 1
    input.value = next; input.setSelectionRange(cursor, cursor); changed(); close(); input.focus({ preventScroll: true })
  }
  function refresh() {
    const query = mentionQuery(input.value, input.selectionStart ?? input.value.length), members = getMembers()
    if (composing || input.hidden || !query || !members.length || input.selectionStart !== input.selectionEnd) { close(); return }
    candidates = [{ id: '*', name: '所有人' }, ...members].filter(member => member.name.toLocaleLowerCase().includes(query.query.toLocaleLowerCase())).slice(0, 10)
    if (!candidates.length) { close(); return }
    selected = 0; list.replaceChildren()
    for (const [index, candidate] of candidates.entries()) {
      const option = document.createElement('button'); option.type = 'button'; option.id = `${list.id}-${index}`; option.setAttribute('role', 'option'); option.tabIndex = -1
      option.textContent = `@${candidate.name}${needsIdentity(candidate) ? ` · ${candidate.id}` : ''}`; option.onpointerdown = event => event.preventDefault(); option.onclick = () => choose(index); list.append(option)
    }
    list.hidden = false; input.setAttribute('aria-expanded', 'true'); highlight()
  }
  const key = (event: KeyboardEvent) => {
    if (composing || event.isComposing || event.keyCode === 229 || list.hidden) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopImmediatePropagation(); selected = (selected + (event.key === 'ArrowDown' ? 1 : -1) + candidates.length) % candidates.length; highlight() }
    else if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); event.stopImmediatePropagation(); choose(selected) }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close() }
  }
  const start = () => { composing = true; close() }, end = () => { composing = false; refresh() }
  input.addEventListener('input', refresh); input.addEventListener('click', refresh); input.addEventListener('keydown', key, true)
  input.addEventListener('compositionstart', start); input.addEventListener('compositionend', end); input.addEventListener('blur', close)
  return { close, destroy() {
    close(); list.remove(); input.removeEventListener('input', refresh); input.removeEventListener('click', refresh); input.removeEventListener('keydown', key, true)
    input.removeEventListener('compositionstart', start); input.removeEventListener('compositionend', end); input.removeEventListener('blur', close)
    input.removeAttribute('aria-controls'); input.removeAttribute('aria-autocomplete'); input.removeAttribute('aria-expanded')
  } }
}
