// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deferred, fixture, item } from '../appointments/fixtures.test-support'
import { readAppointments, updateAppointments } from '../appointments/repository'
import { storyIdentity } from './chat-metadata'
import { readVerifiedChatMetadata, updateVerifiedChatMetadata } from './verified-chat-metadata'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('verified metadata transactions', () => {
  it('serializes across Apps, hides staged fields from readers, and rolls back only the failed field', async () => {
    const f = fixture(); f.put([item()])
    f.native.chatMetadata.chronicle = { cursor: -1 }
    const gate = deferred<void>()
    f.native.saveMetadata.mockImplementationOnce(async () => { await gate.promise; f.native.chatMetadata.other = 'keep'; throw new Error('disk unavailable') })
    const first = updateVerifiedChatMetadata(f.host, storyIdentity(f.host), 'chronicle', '纪要', () => ({ cursor: 5 }))
    const rejected = expect(first).rejects.toThrow('disk unavailable')
    await vi.waitFor(() => expect(f.native.saveMetadata).toHaveBeenCalledOnce())
    expect(readVerifiedChatMetadata('chronicle')).toEqual({ cursor: -1 })
    const second = updateAppointments(f.host, book => { book.items.push(item('two')) })
    expect(readAppointments(f.host).items).toHaveLength(1)
    gate.resolve(); await rejected; await second
    expect(f.native.chatMetadata.chronicle).toEqual({ cursor: -1 })
    expect(f.disk()).toMatchObject({ chronicle: { cursor: -1 }, other: 'keep' })
    expect(readAppointments(f.host).items).toHaveLength(2)
  })
  it('reads the group chat header without requiring a character card', async () => {
    const f = fixture(); f.native.groupId = 'group'; f.native.characters = []; f.native.characterId = -1
    await updateVerifiedChatMetadata(f.host, storyIdentity(f.host), 'chronicle', '纪要', () => ({ cursor: 4 }))
    const [endpoint, init] = f.fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(endpoint).toBe('/api/chats/group/get'); expect(JSON.parse(init.body as string)).toEqual({ id: 'one' })
    expect(readVerifiedChatMetadata('chronicle')).toEqual({ cursor: 4 })
    await updateAppointments(f.host, book => { book.items.push(item()) })
    expect(readAppointments(f.host).items).toHaveLength(1)
    expect(readAppointments(f.host).storyKey).toBe('group:group::one')
  })
  it('preserves a newer external field replacement when readback fails', async () => {
    const f = fixture()
    f.native.chatMetadata.chronicle = 'old'
    f.native.saveMetadata.mockImplementationOnce(async () => { f.native.chatMetadata.chronicle = 'external replacement'; throw new Error('write failed') })
    await expect(updateVerifiedChatMetadata(f.host, storyIdentity(f.host), 'chronicle', '纪要', () => 'ours')).rejects.toThrow('write failed')
    expect(readVerifiedChatMetadata('chronicle')).toBe('external replacement')
  })
})
