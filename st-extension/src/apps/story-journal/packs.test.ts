// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixture } from '../appointments/fixtures.test-support'
import { readAppointments } from '../appointments/repository'
import { appointmentContacts } from '../appointments/contacts'
import { applyPlayPack, exportPlayPack, parsePlayPack } from './packs'
import { BUILTIN_PLAYS } from './builtin-packs'
import { readJournal } from './repository'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('story play packs', () => {
  it('previews/remaps roles, applies both domains atomically, and rejects repeat application', async () => {
    const f = fixture(); f.put([])
    const pack = parsePlayPack(BUILTIN_PLAYS[1]), mapping = { witness: { contactId: '', name: '证人甲' }, partner: { contactId: 'avatar:alice.png', name: '' } }
    await applyPlayPack(f.host, pack, mapping, '2026-12-31')
    const data = readJournal(f.host), book = readAppointments(f.host)
    expect(data.strictKnowledge).toBe(true)
    expect(appointmentContacts(f.host).some(person => person.name === '证人甲')).toBe(true)
    expect(data.clues.every(clue => clue.status === 'rumor')).toBe(true)
    expect(book.items[0]).toMatchObject({ date: '2027-01-01', reminder: false, status: 'planned', letters: [] })
    expect(book.items[0].participants).toHaveLength(2)
    expect(f.native.saveMetadata).toHaveBeenCalledOnce()
    await expect(applyPlayPack(f.host, pack, mapping, '2026-12-31')).rejects.toThrow('已经')
    expect(readAppointments(f.host).items).toHaveLength(1)
    const exported = parsePlayPack(exportPlayPack(f.host, '导出'))
    expect(JSON.stringify(exported)).not.toContain('avatar:alice.png')
    expect(JSON.stringify(exported)).not.toContain('apiKey')
    expect(exported.appointments).toHaveLength(1)
  })
  it('does not partially install a pack when native persistence silently fails', async () => {
    const f = fixture(); f.put([]); const before = structuredClone(f.native.chatMetadata)
    f.native.saveMetadata.mockImplementationOnce(async () => {})
    await expect(applyPlayPack(f.host, BUILTIN_PLAYS[0], { friend: { contactId: 'avatar:alice.png', name: '' } }, '')).rejects.toThrow('未保存')
    expect(f.native.chatMetadata).toEqual(before)
  })
  it('rejects unknown roles, oversized inputs, invalid offsets and executable image schemes', () => {
    const pack = structuredClone(BUILTIN_PLAYS[0])
    expect(() => parsePlayPack({ ...pack, format: 'other' })).toThrow('支持')
    expect(() => parsePlayPack({ ...pack, rules: 'x'.repeat(513000) })).toThrow('512')
    expect(() => parsePlayPack({ ...pack, appointments: [{ ...pack.appointments[0], roles: ['unknown'] }] })).toThrow('未声明')
    expect(() => parsePlayPack({ ...pack, appointments: [{ ...pack.appointments[0], dayOffset: -1 }] })).toThrow('偏移')
    expect(() => parsePlayPack({ ...pack, scenes: [{ ...pack.scenes[0], portrait: 'javascript:alert(1)' }] })).toThrow('图片')
  })
})
