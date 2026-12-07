// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultSettings } from '../../../../core/types'
import { fixture } from '../appointments/fixtures.test-support'
import { createJournalView } from './view'
import { readJournal } from './repository'
import { storyIdentity } from '../shared/chat-metadata'
import { signature } from '../appointments/model'
import { CHAPTER_RESTORE_KEY, readAttachmentRestore } from './chapter-restore'

let clean = () => {}
afterEach(() => { clean(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren() })
function mount(tab = 'people') {
  const f = fixture(); f.put([])
  const settings = { ...createDefaultSettings(), apps: f.settings.apps }
  f.host.getSettings = () => settings
  const view = createJournalView(f.host, tab); document.body.append(view.root); clean = view.destroy
  const click = (label: string) => {
    const button = [...view.root.querySelectorAll('button')].find(button => button.textContent === label)
    expect(button, `button ${label}`).toBeDefined(); button!.click()
  }
  const fill = (label: string, value: string) => {
    const field = view.root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)
    expect(field, `field ${label}`).toBeDefined(); field!.value = value; field!.dispatchEvent(new Event('input', { bubbles: true }))
  }
  return { ...f, view, click, fill }
}
describe('story journal editor', () => {
  it('offers undo recovery after reopening a play pack whose settings reverted but completion marker was lost', async () => {
    const f = mount('packs')
    f.native.chatMetadata[CHAPTER_RESTORE_KEY] = { v: 1, story: storyIdentity(f.host), chapterId: 'play:test',
      selected: { wechat: false, newvar: false, appearance: true }, previous: { appearance: { theme: 'tavern' } },
      status: 'undoing', after: 'previous', undoneAfter: signature(JSON.stringify([null, null, f.host.getSettings().apps.appearance])) }
    await f.native.saveMetadata(); f.click('玩法')
    expect(f.view.root.textContent).toContain('上次撤销尚未核对完成')
    f.click('撤销上次玩法的变量／外观变更')
    await vi.waitFor(() => expect(readAttachmentRestore()?.status).toBe('undone'))
    expect(f.disk()[CHAPTER_RESTORE_KEY]).toMatchObject({ status: 'undone' })
    expect(f.view.root.textContent).toContain('已撤销变量／外观变更')
  })
  it('keeps a gift as a pending action until its actual outcome is confirmed, preserving the form on disk failure', async () => {
    const f = mount('actions'); vi.spyOn(console, 'warn').mockImplementation(() => {})
    f.click('准备一件事'); f.fill('待办标题', '送花'); f.fill('准备说的话或做的事', '带一束花')
    f.view.root.querySelector<HTMLInputElement>('.sj-editor input[type=checkbox]')!.checked = true
    f.fill('确认后记录的关系（可留空）', '可以谈心的朋友'); f.click('保存准备事项')
    await vi.waitFor(() => expect(readJournal(f.host).actions).toHaveLength(1))
    expect(readJournal(f.host).memories).toHaveLength(0)
    f.click('核对并确认结果'); f.fill('实际发生的结果', '她收下了花，一起聊了很久')
    f.native.saveMetadata.mockImplementationOnce(async () => {})
    f.click('确认结果并更新手帐')
    await vi.waitFor(() => expect(f.view.root.textContent).toContain('未保存到聊天文件'))
    expect(f.view.root.querySelector<HTMLTextAreaElement>('[aria-label="实际发生的结果"]')!.value).toContain('收下了花')
    f.click('确认结果并更新手帐')
    await vi.waitFor(() => expect(readJournal(f.host).actions[0].status).toBe('confirmed'))
    expect(readJournal(f.host).relationships[0].description).toBe('可以谈心的朋友')
  })
  it('preserves a memory draft on save failure, locks the editor and succeeds on retry', async () => {
    const f = mount(); vi.spyOn(console, 'warn').mockImplementation(() => {})
    f.click('记一段共同经历'); f.fill('回忆标题', '收到一朵花'); f.fill('共同经历', '一起看花，收到一朵小花。')
    f.native.saveMetadata.mockImplementationOnce(async () => {})
    f.click('保存共同经历')
    expect(f.view.root.querySelector<HTMLFieldSetElement>('.sj-editor')!.disabled).toBe(true)
    await vi.waitFor(() => expect(f.view.root.textContent).toContain('未保存到聊天文件'))
    expect(f.view.root.querySelector<HTMLInputElement>('[aria-label="回忆标题"]')!.value).toBe('收到一朵花')
    expect(readJournal(f.host).memories).toHaveLength(0)
    f.click('保存共同经历')
    await vi.waitFor(() => expect(readJournal(f.host).memories).toHaveLength(1))
    expect(f.view.root.textContent).toContain('一起看花，收到一朵小花。')
  })
  it('edits a private clue, enables strict knowledge, and clears the old editor on chat switch', async () => {
    const f = mount('clues')
    f.click('记一条线索'); f.fill('线索标题', '<img src=x>'); f.fill('线索内容', '尚未确认的秘密')
    f.click('保存线索')
    await vi.waitFor(() => expect(readJournal(f.host).clues).toHaveLength(1))
    expect(f.view.root.querySelector('img')).toBeNull()
    const strict = f.view.root.querySelector<HTMLInputElement>('.sj-list input[type=checkbox]')!
    strict.click(); await vi.waitFor(() => expect(readJournal(f.host).strictKnowledge).toBe(true))
    f.click('修订线索／知情者'); f.native.chatId = 'new'; f.native.chatMetadata = {}; f.switched()
    expect(f.view.root.textContent).not.toContain('尚未确认的秘密')
    expect(f.view.root.querySelector<HTMLFieldSetElement>('.sj-editor')!.hidden).toBe(true)
  })
  it('maps a builtin play pack through the preview and exposes the resulting scenes', async () => {
    const f = mount('packs')
    f.click('预览校园日常'); f.fill('玩法起始剧情日期（可留空）', '2026-12-05'); f.fill('变量模板如何加入', 'skip'); f.click('按预览加入故事')
    await vi.waitFor(() => expect(readJournal(f.host).scenes).toHaveLength(1))
    f.click('场景'); expect(f.view.root.textContent).toContain('放学后的教室')
    f.click('应用场景'); await vi.waitFor(() => expect(readJournal(f.host).activeScene).toBeTruthy())
    f.click('停止场景演出'); await vi.waitFor(() => expect(readJournal(f.host).activeScene).toBe(''))
  })
})
