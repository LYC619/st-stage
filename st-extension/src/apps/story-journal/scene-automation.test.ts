// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixture, item, deferred } from '../appointments/fixtures.test-support'
import { normalizeBook } from '../appointments/model'
import { emitStoryEvent } from '../shared/story-events'
import * as dates from '../shared/story-date'
import * as state from '../story-state/store'
import { normalizeJournal, sceneCondition, type Scene } from './model'
import { matchesScene, type SceneFacts } from './scene-conditions'
import { createSceneAutomation } from './scene-automation'
import { readJournal, updateJournal } from './repository'

const cleanup: Array<() => void> = []
afterEach(() => { cleanup.splice(0).forEach(fn => fn()); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const scene = (id = 'night'): Scene => ({ id, name: 'Night', keywords: [], background: '', portrait: '', weather: '', state: '', condition: { from: '', to: '', start: '22:00', end: '05:00', event: '', target: '' } })
describe('scene conditions and automation', () => {
  it('requires recorded time, handles midnight windows and rejects corrupted conditions', () => {
    const facts: SceneFacts = { date: '2026-12-06', clock: '', messages: '', journal: normalizeJournal(undefined, 'story'), appointments: normalizeBook(undefined, 'story'), validSource: () => true }
    expect(matchesScene(scene(), facts)).toBe(false)
    expect(matchesScene(scene(), { ...facts, clock: '00:00' })).toBe(true)
    expect(matchesScene(scene(), { ...facts, clock: '12:00' })).toBe(false)
    expect(matchesScene({ ...scene(), condition: sceneCondition({ from: 'nonsense' }) }, facts)).toBe(false)
    expect(matchesScene({ ...scene(), condition: { from: '', to: '', start: '', end: '', event: 'appointment', target: 'one' } }, { ...facts, appointments: normalizeBook({ items: [item()] }, 'story') })).toBe(false)
  })
  it('only changes an opted-in scene, stops after a manual pause, and preserves the old scene on swallowed save failure', async () => {
    const f = fixture(); f.put([]); vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(dates, 'storyToday').mockResolvedValue(new Date(2026, 11, 6))
    f.native.chatMetadata[state.META_KEY] = { stat_data: { 时间: { 时: 23, 分: 10 } } }
    await updateJournal(f.host, journal => { journal.scenes = [scene()]; journal.activeScene = 'day' })
    const controller = createSceneAutomation(f.host); cleanup.push(controller.destroy)
    await controller.trigger(); expect(readJournal(f.host).activeScene).toBe('day')
    await updateJournal(f.host, journal => { journal.sceneAutomation = 'auto' })
    await vi.waitFor(() => expect(readJournal(f.host).activeScene).toBe('night'))
    expect(readJournal(f.host).previousScene).toBe('day')
    await updateJournal(f.host, journal => { journal.activeScene = ''; journal.sceneAutomation = 'off'; journal.sceneAutomationMark = '' })
    f.message(); await controller.trigger(); expect(readJournal(f.host).activeScene).toBe('')
    // Install failure only after persisting opt-in, before the asynchronous condition read completes.
    await updateJournal(f.host, journal => { journal.sceneAutomation = 'auto' })
    f.native.saveMetadata.mockImplementationOnce(async () => {})
    await vi.waitFor(() => expect(f.host.toast).toHaveBeenCalledWith('warning', expect.stringContaining('未保存')))
    expect(readJournal(f.host).activeScene).toBe('')
    emitStoryEvent({ type: 'story-state-updated' })
    await vi.waitFor(() => expect(readJournal(f.host).activeScene).toBe('night'))
  })
  it('leaves ambiguous matches to the player and drops delayed results after switching stories', async () => {
    const f = fixture(); f.put([])
    f.native.chatMetadata[state.META_KEY] = { stat_data: { 时间: { 时: 23, 分: 0 } } }
    vi.spyOn(dates, 'storyToday').mockResolvedValue(new Date(2026, 11, 6))
    await updateJournal(f.host, journal => { journal.scenes = [scene('a'), scene('b')]; journal.sceneAutomation = 'auto' })
    const controller = createSceneAutomation(f.host); cleanup.push(controller.destroy)
    await vi.waitFor(() => expect(f.host.toast).toHaveBeenCalledWith('info', expect.stringContaining('多个场景')))
    expect(readJournal(f.host).activeScene).toBe('')
    const gate = deferred<Date | null>(); vi.mocked(dates.storyToday).mockReturnValue(gate.promise)
    const work = controller.trigger()
    f.native.chatId = 'another'; f.native.chatMetadata = {}; f.switched(); gate.resolve(new Date(2026, 11, 6)); await work
    expect(f.native.chatMetadata).toEqual({})
  })
})
