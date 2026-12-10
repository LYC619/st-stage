import { describe, expect, it, vi } from 'vitest'
import { IMPORT_DATA_URL_LIMIT, safeImportedImageUrl } from './safe-image-url'
import { normalizeAttachments } from '../story-journal/chapter-attachments'
import { parsePlayPack } from '../story-journal/packs'
import { BUILTIN_PLAYS } from '../story-journal/builtin-packs'
import { resolveCharacterAvatarUrl } from '../wechat/bridge'
import { auditLimits, digestHex } from '../gallery/asset-tools'

describe('safeImportedImageUrl (P2-9 / P2-6)', () => {
  it('accepts same-origin, bundled relative, trusted hosts and small bitmap data', () => {
    for (const url of ['/user/images/a.png', 'photos/bedroom1.png', 'https://i.ibb.co/x/a.webp', 'https://files.catbox.moe/a.png', 'data:image/png;base64,AQID']) expect(safeImportedImageUrl(url)).toBe(url)
  })
  it('rejects trackers, protocol-relative, credentials, scripts, control chars and oversized data', () => {
    for (const url of ['https://tracker.test/x.png', 'http://i.ibb.co/a.png', '//evil.test/a.png', 'https://u:p@i.ibb.co/a.png', 'javascript:alert(1)', '\x01javascript:alert(1)', 'data:text/html;base64,AA==', 'data:image/svg+xml;base64,AA==', `data:image/png;base64,${'A'.repeat(IMPORT_DATA_URL_LIMIT)}`, 'a b.png', 42]) expect(safeImportedImageUrl(url)).toBe('')
  })
})

describe('chapter snapshot asset.file (P2-9)', () => {
  const snapshot = (file: string) => ({ wechat: { contacts: [], conversations: [{ key: 'k', conversation: { messages: [{ sender: 'contact', type: 'image', content: 'p', time: {}, asset: { name: 'n', file } }], state: {}, currentDay: 1 } }] } })
  it('drops untrusted external asset urls with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const message = normalizeAttachments(snapshot('https://tracker.test/x.png')).wechat!.conversations[0].conversation.messages[0]
    expect(message.asset).toBeUndefined(); expect(warn).toHaveBeenCalled(); warn.mockRestore()
  })
  it('keeps bundled asset paths', () => {
    expect(normalizeAttachments(snapshot('photos/a.png')).wechat!.conversations[0].conversation.messages[0].asset?.file).toBe('photos/a.png')
  })
})

describe('play pack scene images (P2-6)', () => {
  const base = structuredClone(BUILTIN_PLAYS[0]) as unknown as Record<string, unknown> & { scenes: Array<Record<string, unknown>> }
  const scene = { ...(base.scenes[0] ?? { name: '场景' }) }
  it('rejects arbitrary external hosts and data urls over 256 KB', () => {
    expect(() => parsePlayPack({ ...base, scenes: [{ ...scene, background: 'https://tracker.test/bg.png' }] })).toThrow('场景图片')
    expect(() => parsePlayPack({ ...base, scenes: [{ ...scene, portrait: `data:image/png;base64,${'A'.repeat(300 * 1024)}` }] })).toThrow('场景图片')
  })
  it('accepts trusted image hosts', () => {
    expect(parsePlayPack({ ...base, scenes: [{ ...scene, background: 'https://i.ibb.co/a/bg.webp' }] }).scenes[0].background).toBe('https://i.ibb.co/a/bg.webp')
  })
})

describe('character avatar resolver (P2-10)', () => {
  it('returns undefined for protocol-relative, non-bitmap data, unsafe schemes, credentials, and control chars', () => {
    for (const bad of ['//evil.test/a.png', 'data:text/html;base64,AA==', 'data:image/svg+xml;base64,AA==', 'javascript:alert(1)', 'https://u:p@example.test/a.png', '\x01javascript:alert(1)']) {
      expect(resolveCharacterAvatarUrl(bad)).toBeUndefined()
    }
  })
  it('keeps same-origin paths, bitmap data, https urls, and plain avatar filenames', () => {
    expect(resolveCharacterAvatarUrl('/characters/a.png')).toBe('/characters/a.png')
    expect(resolveCharacterAvatarUrl('data:image/png;base64,AQID')).toBe('data:image/png;base64,AQID')
    expect(resolveCharacterAvatarUrl('https://i.ibb.co/x/a.png')).toBe('https://i.ibb.co/x/a.png')
    expect(resolveCharacterAvatarUrl('Alice.png')).toBe('/characters/Alice.png')
  })
})

describe('gallery audit memory guards (P2-12)', () => {
  it('tightens batch and pixel limits on mobile', () => {
    expect(auditLimits(true).batchBytes).toBe(24 * 1024 * 1024); expect(auditLimits(true).pixels).toBe(4_000_000)
    expect(auditLimits(false).batchBytes).toBe(96 * 1024 * 1024)
  })
  it('deduplicates by length-prefixed SHA-256 digest and matches Web Crypto on non-HTTPS LAN fallback', async () => {
    const samples = [
      new Uint8Array([]),
      new Uint8Array([1, 2, 3]),
      new Uint8Array(Array.from({ length: 200 }, (_, i) => i % 251)),
      new Uint8Array([9, 8, 1, 2, 3, 7]).subarray(2, 5),
    ]
    const native = await Promise.all(samples.map(sample => digestHex(sample)))
    expect(native[1]).toBe(native[3])
    expect(native[1].startsWith('3:')).toBe(true)
    expect(native[1]).not.toBe(await digestHex(new Uint8Array([1, 2, 4])))
    vi.stubGlobal('crypto', {})
    try {
      const fallback = await Promise.all(samples.map(sample => digestHex(sample)))
      expect(fallback).toEqual(native)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
