import { describe, expect, it, vi } from 'vitest'
import { deleteNested, getNested, isSafePath, setNested, splitPath } from './path-utils'

const pollutionKey = '__stStagePathPolluted__'

describe('nested path safety', () => {
  it.each([
    '__proto__.polluted',
    'safe.__proto__.polluted',
    'prototype.polluted',
    'safe.prototype.polluted',
    'constructor.polluted',
    'safe.constructor.polluted',
  ])('rejects the dangerous path %s', (path) => {
    expect(splitPath(path)).toEqual([])
  })

  it.each(['__proto__', 'prototype', 'constructor'])(
    'does not write through the dangerous segment %s',
    (segment) => {
      const target: Record<string, unknown> = {}
      try {
        setNested(target, `${segment}.${pollutionKey}`, true)
        expect(({} as Record<string, unknown>)[pollutionKey]).toBeUndefined()
      } finally {
        delete (Object.prototype as Record<string, unknown>)[pollutionKey]
      }
    },
  )

  it('does not read or delete paths containing dangerous segments', () => {
    const target = Object.create(null) as Record<string, unknown>
    target.safe = { constructor: { keep: true } }

    expect(getNested(target, 'safe.constructor.keep')).toBeUndefined()
    deleteNested(target, 'safe.constructor.keep')

    expect(target).toEqual({ safe: { constructor: { keep: true } } })
  })

  it('preserves normal dotted paths', () => {
    const target: Record<string, unknown> = {}

    setNested(target, '状态.体力', 100)
    expect(getNested(target, '状态.体力')).toBe(100)

    deleteNested(target, '状态.体力')
    expect(getNested(target, '状态.体力')).toBeUndefined()
    expect(target).toEqual({ 状态: {} })
  })

  it('keeps intermediate arrays when the next segment is an index (P2-11)', () => {
    const target: Record<string, unknown> = { 背包: [{ 名称: '药水', 数量: 1 }, { 名称: '剑', 数量: 1 }] }
    expect(setNested(target, '背包.0.数量', 3)).toBe(true)
    expect(Array.isArray(target.背包)).toBe(true)
    expect(target.背包).toEqual([{ 名称: '药水', 数量: 3 }, { 名称: '剑', 数量: 1 }])
  })

  it('rejects a non-index or oversized index segment under an array without touching data (P2-11)', () => {
    const target: Record<string, unknown> = { 背包: [{ 数量: 1 }] }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(setNested(target, '背包.名称.x', 3)).toBe(false)
    expect(setNested(target, '背包.999999999.数量', 3)).toBe(false)
    expect(target).toEqual({ 背包: [{ 数量: 1 }] })
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('still creates missing intermediate objects', () => {
    const target: Record<string, unknown> = { a: 1 }
    expect(setNested(target, 'a.b.c', 2)).toBe(true)
    expect(target).toEqual({ a: { b: { c: 2 } } })
  })

  it.each(['', '.', '.状态', '状态.', '状态..体力'])(
    'rejects empty path segments in %j',
    (path) => {
      expect(isSafePath(path)).toBe(false)
      expect(splitPath(path)).toEqual([])
    },
  )
})
