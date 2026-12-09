import { expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { readImportArchive } from './import-archive'
import { executeImport, planArchive, validateImportTargets } from './import-plan'
import type { ImportBridge, ImportInventory } from './import-bridge'
import { minimalRestoreSettings } from './import-settings'
it('keeps only known regex-script fields from imported settings', () => {
  const data = minimalRestoreSettings({ extension_settings: { regex: [{ id: 'r1', scriptName: 'n', findRegex: '/a/', replaceString: 'b', __proto_evil: 1, onLoad: 'x' }] } })
  expect(data.extension_settings?.regex).toEqual([{ id: 'r1', scriptName: 'n', findRegex: '/a/', replaceString: 'b' }])
})
const inventory: ImportInventory = { characters: ['Alice'], worlds: ['World'], presets: [], chats: { Alice: ['old'] }, settings: {} }
async function archive(files: Record<string, string | Uint8Array>) { const zip = new JSZip(); for (const [path, data] of Object.entries(files)) zip.file(path, data); return readImportArchive(await zip.generateAsync({ type: 'uint8array' })) }
it('previews supported types, skips conflicts and requires a mapped character', async () => {
  const data = await archive({ 'worlds/World.json': '{"entries":{}}', 'chats/Missing/a.jsonl': '{"chat_metadata":{}}\n', 'secrets.json': '{}' })
  const plan = planArchive(data, inventory)
  expect(plan.map(item => item.selected)).toEqual([false, true, false])
  expect(() => validateImportTargets(plan, inventory)).toThrow('没有匹配角色')
  plan[1].owner = 'Alice'; expect(validateImportTargets(plan, inventory)).toHaveLength(1)
})
it('checks all selected files before writing and backs up replacements first', async () => {
  const data = await archive({ 'worlds/World.json': '{"entries":{}}', 'OpenAI Settings/new.json': '{}' }), plan = planArchive(data, inventory)
  plan[0].selected = true
  const order: string[] = [], bridge: ImportBridge = {
    inventory: async () => inventory, backup: async target => target.conflict ? { path: target.entry.path, data: 'old' } : undefined,
    write: vi.fn(async target => { order.push(target.entry.kind) }),
  }
  await executeImport({ targets: plan, inventory, bridge, signal: new AbortController().signal, backup: async files => { expect(files).toHaveLength(1); order.push('backup') }, log: () => {} })
  expect(order).toEqual(['backup', 'world', 'preset'])
  const bad = planArchive(await archive({ 'worlds/Bad.json': 'bad' }), inventory)
  await expect(executeImport({ targets: bad, inventory, bridge, signal: new AbortController().signal, backup: async () => {}, log: () => {} })).rejects.toThrow('JSON')
  expect(bridge.write).toHaveBeenCalledTimes(2)
})
it('finishes the current write after cancellation and records uncertain write failures', async () => {
  const targets = planArchive(await archive({ 'worlds/A.json': '{"entries":{}}', 'worlds/B.json': '{"entries":{}}' }), inventory)
  const controller = new AbortController(), log = vi.fn(), write = vi.fn(async (_target, _data, signal) => { controller.abort(); expect(signal.aborted).toBe(false) })
  const bridge: ImportBridge = { inventory: async () => inventory, backup: async () => undefined, write }
  await expect(executeImport({ targets, inventory, bridge, signal: controller.signal, backup: async () => {}, log })).rejects.toThrow()
  expect(write).toHaveBeenCalledOnce(); expect(log).toHaveBeenCalledWith(expect.objectContaining({ status: 'done' }))
  write.mockRejectedValueOnce(new Error('network'))
  await expect(executeImport({ targets, inventory, bridge, signal: new AbortController().signal, backup: async () => {}, log })).rejects.toThrow('最后一项可能已写入')
  expect(log).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'unknown' }))
})
it('rejects traversal, colliding paths, corrupted data and oversized entries', async () => {
  for (const name of ['../outside.json', 'con.json', 'x\\evil.json']) {
    const zip = new JSZip(); zip.file(name, 'data'); await expect(readImportArchive(await zip.generateAsync({ type: 'uint8array' }))).rejects.toThrow()
  }
  const zip = new JSZip(); zip.file('worlds/A.json', '{}'); zip.file('worlds/a.json', '{}')
  await expect(readImportArchive(await zip.generateAsync({ type: 'uint8array' }))).rejects.toThrow('冲突')
  const clean = new JSZip(); clean.file('settings.json', 'special-body'); const bytes = await clean.generateAsync({ type: 'uint8array', compression: 'STORE' })
  const index = Buffer.from(bytes).indexOf('special-body'); bytes[index] ^= 1
  const parsed = await readImportArchive(bytes); await expect(parsed.entries[0].read()).rejects.toThrow('校验失败')
})
