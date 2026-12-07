// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultSettings } from '../../../../core/types'
import { fixture } from '../appointments/fixtures.test-support'
import { defaultNewvarData } from '../newvar/config'
import { parsePlayPack } from './packs'
import { BUILTIN_PLAYS } from './builtin-packs'
import { installPlayVariables, variableConflicts } from './pack-options'
import { installPlayPack } from './pack-install'
import { readJournal } from './repository'
import { readAppointments } from '../appointments/repository'
import { readAttachmentRestore, undoChapterAttachments } from './chapter-restore'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('play pack variable and appearance options', () => {
  it('validates definitions and gives explicit keep/replace behavior for parent-child path conflicts', () => {
    const pack = parsePlayPack(BUILTIN_PLAYS[0]), current = defaultNewvarData()
    current.enabled = true
    current.schema.variables = [{ key: '时间', type: 'string', default: 'keep', description: '' }]
    expect(variableConflicts(current, pack.variables!)).toContain('时间.日期')
    const keep = installPlayVariables(current, pack.variables!, { variables: 'merge', conflicts: 'keep', appearance: false }, 'play')
    expect(keep.schema.variables.some(row => row.key === '时间')).toBe(true)
    expect(keep.schema.variables.some(row => row.key === '时间.日期')).toBe(false)
    const replace = installPlayVariables(current, pack.variables!, { variables: 'merge', conflicts: 'replace', appearance: false }, 'play')
    expect(replace.schema.variables.some(row => row.key === '时间')).toBe(false)
    expect(replace.schema.variables.some(row => row.key === '时间.日期')).toBe(true)
    expect(replace.enabled).toBe(false)
    const template = installPlayVariables(current, pack.variables!, { variables: 'template', conflicts: 'keep', appearance: false }, 'play')
    expect(template.enabled).toBe(true); expect(template.schema).toEqual(current.schema)
    expect(template.customTemplates).toHaveLength(1)
    expect(() => parsePlayPack({ ...pack, variables: { name: 'Bad', variables: [{ key: '__proto__.key', type: 'string' }] } })).toThrow('路径')
    expect(() => parsePlayPack({ ...pack, appearance: { wallpaper: 'javascript:alert(1)' } })).toThrow('图片')
  })
  it('retries an account save without duplicating story entries, preserves API config, and can undo the imported template and appearance', async () => {
    const f = fixture(); f.put([])
    let settings = createDefaultSettings()
    settings.apps.newvar = defaultNewvarData(); settings.apps.appearance = { theme: 'aurora' }; settings.apps.api = { secret: 'KEEP_API' }
    f.host.getSettings = () => settings; f.host.updateSettings = next => { settings = next }
    let saved = structuredClone(settings), fail = true
    const nativeFetch = f.fetcher.getMockImplementation()!
    vi.stubGlobal('fetch', vi.fn(async (url: string, ...args: unknown[]) => url === '/api/settings/get'
      ? { ok: true, json: async () => ({ settings: JSON.stringify({ extension_settings: { sprite_overlay: saved } }) }) }
      : (nativeFetch as (...args: unknown[]) => unknown)(url, ...args)))
    const load = async () => ({ saveSettings: async () => { if (!fail) saved = structuredClone(settings) } })
    const pack = parsePlayPack(BUILTIN_PLAYS[0]), choice = { variables: 'template' as const, conflicts: 'keep' as const, appearance: true }
    const expected = { newvar: JSON.stringify(settings.apps.newvar), appearance: JSON.stringify(settings.apps.appearance) }
    const install = () => installPlayPack(f.host, pack, { friend: { contactId: 'avatar:alice.png', name: '' } }, '', choice, expected, load)
    await expect(install()).rejects.toThrow('故事条目已加入')
    expect(readJournal(f.host).scenes).toHaveLength(1); expect(readAppointments(f.host).items).toHaveLength(2)
    expect(settings.apps.appearance).toEqual({ theme: 'aurora' })
    fail = false; await install()
    expect(readJournal(f.host).scenes).toHaveLength(1); expect(readAppointments(f.host).items).toHaveLength(2)
    expect(settings.apps.newvar).toMatchObject({ customTemplates: [{ name: pack.variables!.name }] })
    expect(settings.apps.api).toEqual({ secret: 'KEEP_API' })
    expect(JSON.stringify(readAttachmentRestore())).not.toContain('KEEP_API')
    await undoChapterAttachments(f.host, load)
    expect(settings.apps.newvar).toMatchObject({ customTemplates: [] })
    expect(settings.apps.appearance).toMatchObject({ theme: 'aurora' })
  })
})
