// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginSettings } from '../../../../core/types'
import { createNewvarRuntime } from './runtime'
import { NEWVAR_EXTRA_KEY } from './config'
import type { VariableSchema } from './types'

const schema: VariableSchema = {
  id: 'manual-test',
  name: '手动编辑测试',
  version: 1,
  variables: [
    { key: '体力', type: 'number', default: 50, description: '', range: [0, 100] },
    { key: '心情', type: 'enum', default: '平静', description: '', enum: ['开心', '平静'] },
    { key: '在场', type: 'boolean', default: false, description: '' },
    { key: '场景', type: 'string', default: '教室', description: '' },
  ],
}

describe('newvar runtime manual edits', () => {
  let chat: Array<{ mes: string; is_user: boolean; extra?: Record<string, unknown> }>
  let handlers: Map<string, (...args: unknown[]) => void>

  beforeEach(() => {
    chat = [{ mes: '楼层', is_user: false }]
    handlers = new Map()
    Object.defineProperty(window, 'SillyTavern', {
      configurable: true,
      value: { getContext: () => ({ chat, saveChatDebounced: vi.fn(), eventSource: {
        on: (event: string, handler: (...args: unknown[]) => void) => handlers.set(event, handler),
        removeListener: (event: string) => handlers.delete(event),
      } }) },
    })
  })

  function runtime(definitions = schema) {
    const settings = {
      apps: {
        newvar: {
          enabled: true,
          format: 'json_patch',
          injectionDepth: 4,
          schema: definitions,
          customTemplates: [],
        },
      },
    } as unknown as PluginSettings
    return createNewvarRuntime({ getSettings: () => settings, inject: vi.fn() })
  }

  it('拒绝类型错误且不写入快照', () => {
    const app = runtime()

    expect(app.setManualValue('体力', '很多')).toEqual({ ok: false, error: expect.stringContaining('数字') })
    expect(app.getCurrentState().体力).toBe(50)
    expect(chat[0].extra).toBeUndefined()
  })

  it('按引擎策略裁剪越界数字并持久化修正值', () => {
    const app = runtime()

    expect(app.setManualValue('体力', 150)).toEqual({ ok: true, value: 100 })
    expect(app.getCurrentState().体力).toBe(100)
  })

  it('拒绝枚举外值、非布尔值和未定义路径', () => {
    const app = runtime()

    expect(app.setManualValue('心情', '暴怒')).toEqual({ ok: false, error: expect.stringContaining('可选范围') })
    expect(app.setManualValue('在场', 'true')).toEqual({ ok: false, error: expect.stringContaining('开关值') })
    expect(app.setManualValue('未知', 1)).toEqual({ ok: false, error: expect.stringContaining('未定义') })
    expect(app.getCurrentState()).toEqual({ 体力: 50, 心情: '平静', 在场: false, 场景: '教室' })
    expect(chat[0].extra).toBeUndefined()
  })

  it('接受定义匹配的布尔和文本值', () => {
    const app = runtime()

    expect(app.setManualValue('在场', true)).toEqual({ ok: true, value: true })
    expect(app.setManualValue('场景', '天台')).toEqual({ ok: true, value: '天台' })
    expect(app.getCurrentState()).toMatchObject({ 在场: true, 场景: '天台' })
  })

  it('删除在重载和切聊天后保持，同时新定义仍有默认值并支持显式写回', () => {
    const app = runtime()
    app.setManualValue('体力', 75)
    app.deleteVariable('体力')
    expect(app.getCurrentState()).not.toHaveProperty('体力')
    expect(app.buildPreview().split('</status_current_variable>')[0]).not.toContain('体力:')
    expect(app.buildPreview()).not.toContain('undefined')

    chat = JSON.parse(JSON.stringify(chat))
    const loaded = runtime({ ...schema, variables: [...schema.variables, { key: '新增', type: 'number', default: 9, description: '' }] })
    expect(loaded.getCurrentState()).not.toHaveProperty('体力')
    expect(loaded.getCurrentState()).toMatchObject({ 新增: 9, 场景: '教室' })
    loaded.setManualValue('在场', true)
    expect(runtime().getCurrentState()).not.toHaveProperty('体力')

    const previousChat = chat
    chat = [{ mes: '另一聊天', is_user: false }]
    expect(loaded.getCurrentState().体力).toBe(50)
    chat = previousChat
    expect(loaded.getCurrentState()).not.toHaveProperty('体力')
    expect(loaded.setManualValue('体力', 60)).toEqual({ ok: true, value: 60 })
    expect(runtime().getCurrentState().体力).toBe(60)
  })

  it('AI 删除跨楼保持，拒绝的写入不复活变量，合法 add 可以恢复', () => {
    const app = runtime()
    app.start()
    const receive = (ops: unknown[], nextFloor = true) => {
      const message = { is_user: false, mes: `<UpdateVariable>${JSON.stringify(ops)}</UpdateVariable>` }
      if (nextFloor) chat.push(message)
      else chat[0] = message
      handlers.get('message_received')!(chat.length - 1)
    }
    receive([{ op: 'remove', path: '/体力' }], false)
    expect(app.getCurrentState()).not.toHaveProperty('体力')
    receive([{ op: 'replace', path: '/场景', value: '码头' }, { op: 'add', path: '/体力', value: '错误类型' }])
    expect(app.getCurrentState()).toMatchObject({ 场景: '码头' })
    expect(app.getCurrentState()).not.toHaveProperty('体力')
    receive([{ op: 'add', path: '/体力', value: 80 }])
    expect(app.getCurrentState().体力).toBe(80)
    expect(app.getPrevState()).not.toHaveProperty('体力')
    chat.pop()
    expect(app.getCurrentState()).not.toHaveProperty('体力')
    app.dispose()
  })

  it('旧快照继续补默认值，新增快照记录嵌套变量的删除', () => {
    const nestedSchema: VariableSchema = { ...schema, variables: [
      ...schema.variables, { key: '状态.体力', type: 'number', default: 20, description: '' },
    ] }
    chat[0].extra = { [NEWVAR_EXTRA_KEY]: { stat_data: { 场景: '港口' } } }
    const app = runtime(nestedSchema)
    expect(app.getCurrentState()).toMatchObject({ 场景: '港口', 体力: 50, 状态: { 体力: 20 } })
    app.deleteVariable('状态.体力')
    expect(runtime(nestedSchema).getCurrentState()).not.toHaveProperty('状态.体力')
    expect(app.getCurrentState().场景).toBe('港口')
  })

  it('手动编辑遇到数组下非数字下标路径时返回失败且不覆写快照', () => {
    const badSchema: VariableSchema = { ...schema, variables: [
      ...schema.variables, { key: '背包.名称', type: 'string', default: '药水', description: '' },
    ] }
    chat[0].extra = { [NEWVAR_EXTRA_KEY]: { stat_data: { 背包: [{ 数量: 1 }] }, initialized_paths: ['背包.名称'] } }
    const app = runtime(badSchema)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const res = app.setManualValue('背包.名称', '剑')
    warn.mockRestore()
    expect(res).toEqual({ ok: false, error: expect.stringContaining('数字下标') })
    expect(app.getCurrentState().背包).toEqual([{ 数量: 1 }])
  })
})
