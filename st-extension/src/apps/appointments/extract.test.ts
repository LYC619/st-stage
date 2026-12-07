// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { fixture } from './fixtures.test-support'
import { sourceOptions } from './repository'
import { extractAppointmentCandidates } from './extract'
import { storyIdentity } from '../shared/chat-metadata'
import * as ai from '../shared/story-ai'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
function setup() {
  const f = fixture(); f.put([])
  const request = vi.spyOn(ai, 'requestChat').mockResolvedValue('{"candidates":[]}')
  return { ...f, request }
}
it('extracts full message, chronicle and forum text beyond the display excerpt', async () => {
  const f = setup(), tail = '明天一起去看梅花。', longText = '日常铺垫。'.repeat(50) + tail
  f.native.chat[0].mes = longText
  f.native.chatMetadata.st_stage_chronicle = { v: 1, entries: [{ code: 'AM0001', summary: '摘要', text: longText, timeSpan: '2026-12-05', keyDialogue: [], createdAt: 1 }], lastMessageIndex: 0 }
  f.host.getSettings().apps.theater = { stories: { [storyIdentity(f.host)]: { forum: [{ title: '公告', text: longText, board: '镇上', user: 'Alice' }] } } }
  const sources = sourceOptions(f.host)
  expect(sources.map(source => source.kind)).toEqual(['message', 'chronicle', 'forum'])
  for (const source of sources) {
    expect(source.excerpt).not.toContain(tail)
    await extractAppointmentCandidates(f.host, source, new AbortController().signal)
    expect(f.request.mock.calls.at(-1)?.[1][1].content).toContain(tail)
  }
})
it('rejects changed or oversized sources before requesting AI rather than silently truncating', async () => {
  const f = setup(), source = sourceOptions(f.host)[0]
  f.native.chat[0].mes = '已修改'
  await expect(extractAppointmentCandidates(f.host, source, new AbortController().signal)).rejects.toThrow('来源已变化')
  f.native.chat[0].mes = '长'.repeat(60001)
  await expect(extractAppointmentCandidates(f.host, sourceOptions(f.host)[0], new AbortController().signal)).rejects.toThrow('6 万字')
  expect(f.request).not.toHaveBeenCalled()
})
