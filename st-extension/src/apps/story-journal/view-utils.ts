import type { PhoneAppContext } from '../../../../core/phone-registry'
import type { Evidence } from '../appointments/model'
import { appointmentContacts } from '../appointments/contacts'
import { sourceOptions } from '../appointments/repository'
import { storyIdentity } from '../shared/chat-metadata'

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, value = '', className = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag); element.textContent = value; element.className = className; return element
}
export function button(label: string, run: () => void): HTMLButtonElement {
  const result = node('button', label); result.type = 'button'; result.onclick = run; return result
}
export function field(label: string, value = '', multiline = false) {
  const box = node('label', label), input = multiline ? node('textarea') : node('input')
  input.value = value; input.setAttribute('aria-label', label); input.maxLength = multiline ? 4000 : 500
  box.append(input); return { box, input }
}
export function select(label: string, options: Array<[string, string]>, value = '') {
  const box = node('label', label), input = node('select'); input.setAttribute('aria-label', label)
  for (const [id, text] of options) input.append(new Option(text, id))
  input.value = value; box.append(input); return { box, input }
}
export function peoplePicker(ctx: PhoneAppContext, label: string, chosen: string[] = []) {
  const box = node('fieldset'), contacts = appointmentContacts(ctx)
  box.append(node('legend', label))
  const fields = contacts.map(person => {
    const input = node('input'); input.type = 'checkbox'; input.checked = chosen.includes(person.id)
    const row = node('label', person.name); row.prepend(input); box.append(row)
    return { id: person.id, input }
  })
  for (const missing of chosen.filter(id => !contacts.some(person => person.id === id))) {
    const input = node('input'); input.type = 'checkbox'; input.checked = true
    const row = node('label', `已离开通讯录：${missing}`); row.prepend(input); box.append(row); fields.push({ id: missing, input })
  }
  return { box, values: () => fields.filter(field => field.input.checked).map(field => field.id) }
}
export function sourcePicker(ctx: PhoneAppContext, original?: Evidence) {
  const values = sourceOptions(ctx)
  if (original && !values.some(item => item.kind === original.kind && item.key === original.key && item.signature === original.signature)) values.unshift(original)
  const selected = original ? values.findIndex(item => item.kind === original.kind && item.key === original.key && item.signature === original.signature) : -1
  const picker = select('记录依据', [['', '由我确认'], ...values.map((item, i): [string, string] => [String(i), `${item.kind === 'message' ? `消息 ${Number(item.key) + 1}` : item.key} · ${item.excerpt.slice(0, 60)}`])], selected < 0 ? '' : String(selected))
  return { box: picker.box, value: () => picker.input.value === '' ? undefined : values[Number(picker.input.value)] }
}
export function createViewSession(ctx: PhoneAppContext) {
  const root = node('section', '', 'sj-section'), tools = node('div', '', 'sj-actions'), editor = node('fieldset', '', 'sj-editor'), list = node('div', '', 'sj-list'), feedback = node('p', '', 'sj-feedback')
  let alive = true, busy = false
  const scope = storyIdentity(ctx)
  editor.hidden = true; feedback.setAttribute('role', 'status'); root.append(tools, feedback, editor, list)
  const valid = () => alive && scope === storyIdentity(ctx)
  return { root, tools, editor, list, feedback, valid,
    edit(...children: Node[]) { editor.replaceChildren(...children); editor.hidden = false; feedback.textContent = '' },
    close() { editor.replaceChildren(); editor.hidden = true },
    async run(work: () => Promise<void>, success = '已保存。'): Promise<boolean> {
      if (busy || !valid()) return false
      busy = true; editor.disabled = true; root.setAttribute('aria-busy', 'true')
      const buttons = [...root.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('button, input, select, textarea')].map(button => ({ button, disabled: button.disabled }))
      buttons.forEach(({ button }) => { button.disabled = true })
      try {
        await work()
        if (!valid()) return false
        feedback.textContent = success; return true
      } catch (error) {
        console.warn('[st-stage] 故事手帐操作失败', error)
        if (valid()) feedback.textContent = error instanceof Error ? error.message : '操作失败，请重试。'
        return false
      } finally {
        busy = false; editor.disabled = false; root.removeAttribute('aria-busy')
        buttons.forEach(({ button, disabled }) => { button.disabled = disabled })
      }
    },
    destroy() { alive = false; root.remove() },
  }
}
export type JournalView = { root: HTMLElement; render(): void; destroy(): void }
