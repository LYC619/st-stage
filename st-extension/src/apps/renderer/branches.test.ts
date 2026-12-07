// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { migrateSettings } from '../../../../core/migrate'
import { generateBranches } from './branches'
import { mountCardsMode } from './modes/cards'
import { defaultRendererSettings } from './config'
import type { CardsRenderBlock } from './types'
const block: CardsRenderBlock = { version: 1, mode: 'cards', title: 'Paths', cards: [
  { id: 'a', title: 'A', action: 'take A', description: 'first' }, { id: 'b', title: 'B', action: 'take B', description: 'second' },
] }
afterEach(() => { delete window.__stStageMockStoryAi; document.body.replaceChildren() })
it('requires complete, distinct known choices from AI', async () => {
  window.__stStageMockStoryAi = vi.fn(() => JSON.stringify({ branches: [{ id: 'a', text: 'one' }] }))
  const host = { getSettings: () => migrateSettings({}) }, signal = new AbortController().signal
  await expect(generateBranches(host, block, signal)).rejects.toThrow('缺少选项')
  window.__stStageMockStoryAi = vi.fn(() => JSON.stringify({ branches: [{ id: 'a', text: 'one' }, { id: 'b', text: 'two' }] }))
  expect(await generateBranches(host, block, signal)).toHaveLength(2)
})
it('never saves a late result after chat switch and cancels on unmount', async () => {
  const root = document.createElement('div'); document.body.append(root)
  let resolve!: (value: { id: string; text: string }[]) => void, current = true, signal!: AbortSignal
  const writeBranches = vi.fn(() => ({ ok: true as const })), insertDraft = vi.fn()
  const mount = mountCardsMode(root, block, {
    getSettings: defaultRendererSettings, insertDraft,
    choiceMemory: { read: () => null, write: () => ({ ok: true }), isCurrent: () => current, writeBranches },
    generateBranches: (_block, task) => { signal = task; return new Promise(r => { resolve = r }) },
  })
  root.querySelector<HTMLButtonElement>('.st-render-branches-generate')!.click(); current = false
  resolve([{ id: 'a', text: 'one' }, { id: 'b', text: 'two' }]); await Promise.resolve(); await Promise.resolve()
  expect(writeBranches).not.toHaveBeenCalled(); expect(insertDraft).not.toHaveBeenCalled()
  current = true; root.querySelector<HTMLButtonElement>('.st-render-branches-generate')!.click(); mount.destroy(); expect(signal.aborted).toBe(true)
})
it('retries saving the generated result without another AI request', async () => {
  const root = document.createElement('div'); document.body.append(root)
  const writeBranches = vi.fn().mockReturnValueOnce({ ok: false, error: '保存失败' }).mockReturnValue({ ok: true })
  const generateBranches = vi.fn(async () => [{ id: 'a', text: '<script>one</script>' }, { id: 'b', text: 'two' }])
  mountCardsMode(root, block, { getSettings: defaultRendererSettings, generateBranches,
    choiceMemory: { read: () => null, write: () => ({ ok: true }), isCurrent: () => true, writeBranches },
  })
  root.querySelector<HTMLButtonElement>('.st-render-branches-generate')!.click()
  const retry = Array.from(root.querySelectorAll('button')).find(button => button.textContent === '重试保存分支')!
  await vi.waitFor(() => { expect(retry.hidden).toBe(false); expect(retry.disabled).toBe(false) })
  expect(root.querySelector('script')).toBeNull()
  retry.click()
  expect(generateBranches).toHaveBeenCalledTimes(1); expect(writeBranches).toHaveBeenCalledTimes(2)
  await vi.waitFor(() => expect(root.textContent).toContain('分支已保存'))
})
