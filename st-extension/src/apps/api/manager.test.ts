// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiAppData, ApiProfile } from './core'
import { createApiManager } from './manager'
import { fetchModels } from './bridge'

vi.mock('./bridge', () => ({ fetchModels: vi.fn(), readConnection: vi.fn(async () => null) }))

function sourceSelect(): HTMLSelectElement {
  const label = Array.from(document.querySelectorAll('label'))
    .find((item) => item.textContent?.includes('来源'))
  const select = label?.querySelector('select')
  if (!(select instanceof HTMLSelectElement)) throw new Error('找不到来源选择器')
  return select
}

function openManager(data: ApiAppData) {
  const manager = createApiManager({ getData: () => data, setData: vi.fn() })
  manager.open()
  return manager
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.textContent = ''
  Reflect.deleteProperty(window, 'SillyTavern')
})

beforeEach(() => { vi.mocked(fetchModels).mockReset() })

function deferredModels() {
  let resolve!: (models: string[]) => void
  let reject!: (error: Error) => void
  const promise = new Promise<string[]>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function button(label: string): HTMLElement {
  return [...document.querySelectorAll<HTMLElement>('button,[role="button"]')].find(item => item.textContent === label)!
}

function editorInput(label: string): HTMLInputElement {
  const title = [...document.querySelectorAll<HTMLLabelElement>('label')].find(item => item.textContent === label)!
  return document.getElementById(title.htmlFor) as HTMLInputElement
}

function editableManager() {
  let data: ApiAppData = { profiles: [{ version: 2, id: 'edit', name: '测试接口', mainApi: 'openai', source: 'custom', url: 'https://first.example/v1', key: 'test-key', secretId: '', secretMode: 'stored', model: 'existing', settings: {} }] }
  const manager = createApiManager({ getData: () => data, setData: next => { data = next } })
  manager.open()
  document.querySelector<HTMLElement>('[data-profile-id="edit"] .vm-leaf-main')!.click()
  return { manager, data: () => data }
}

describe('API manager model request ownership', () => {
  it.each(['source', 'url', 'key'])('discards a model list after editing the same draft %s', async field => {
    const { manager } = editableManager(), request = deferredModels()
    vi.mocked(fetchModels).mockReturnValueOnce(request.promise)
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('old-model')
    button('从接口获取模型').click()
    if (field === 'source') {
      const select = sourceSelect(); select.value = 'claude'; select.dispatchEvent(new Event('change', { bubbles: true }))
    } else {
      const input = editorInput(field === 'url' ? '接口地址 URL' : 'API Key')
      input.value = field === 'url' ? 'https://second.example/v1' : 'new-key'
      // A result arriving before blur must not erase an in-progress edit either.
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    request.resolve(['old-model']); await request.promise; await Promise.resolve()
    expect(prompt).not.toHaveBeenCalled()
    expect(editorInput('模型 ID（可空）').value).not.toBe('old-model')
    if (field === 'url') expect(editorInput('接口地址 URL').value).toBe('https://second.example/v1')
    if (field === 'key') expect(editorInput('API Key').value).toBe('new-key')
    manager.close()
  })

  it('uses only the latest request when two model loads finish out of order', async () => {
    const { manager, data } = editableManager(), old = deferredModels(), latest = deferredModels()
    vi.mocked(fetchModels).mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise)
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('latest-model')
    button('从接口获取模型').click(); button('从接口获取模型').click()
    latest.resolve(['latest-model']); await latest.promise; await Promise.resolve()
    old.resolve(['old-model']); await old.promise; await Promise.resolve()
    expect(prompt).toHaveBeenCalledOnce()
    expect(editorInput('模型 ID（可空）').value).toBe('latest-model')
    button('保存修改').click()
    expect(data().profiles[0].model).toBe('latest-model')
    manager.close()
  })

  it('does not replace the current editor with an error from an invalidated request', async () => {
    const { manager } = editableManager(), request = deferredModels()
    vi.mocked(fetchModels).mockReturnValueOnce(request.promise)
    button('从接口获取模型').click()
    const select = sourceSelect(); select.value = 'claude'; select.dispatchEvent(new Event('change', { bubbles: true }))
    request.reject(new Error('old endpoint failed')); await request.promise.catch(() => {}); await Promise.resolve()
    expect(document.body.textContent).not.toContain('old endpoint failed')
    manager.close()
  })
})

describe('API manager channel boundary', () => {
  it('sizes the modal explicitly for ST mobile layout and returns focus on Escape', () => {
    const opener = document.createElement('button'); document.body.append(opener); opener.focus()
    const manager = openManager({ profiles: [], nativeCharacterProfiles: { 'avatar:a.png': 'native-one' } })
    const backdrop = document.querySelector<HTMLElement>('.so-manager-backdrop')!
    expect(backdrop.style.height).toBe(`${window.innerHeight}px`)
    expect(backdrop.style.width).toBe(`${window.innerWidth}px`)
    expect(document.activeElement).toBe(document.querySelector('.so-manager-close'))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(manager.isOpen()).toBe(false); expect(document.activeElement).toBe(opener)
  })
  it('new profiles show only the common chat channels', () => {
    const manager = openManager({ profiles: [] })
    const add = Array.from(document.querySelectorAll<HTMLElement>('[role="button"]'))
      .find((button) => button.textContent?.includes('添加连接档案'))
    expect(add).toBeDefined()
    add?.click()

    expect([...sourceSelect().options].map((option) => option.value)).toEqual([
      'openai',
      'claude',
      'openrouter',
      'makersuite',
      'custom',
    ])
    const key = Array.from(document.querySelectorAll<HTMLInputElement>('input'))
      .find((input) => input.type === 'password')
    expect(key?.placeholder).toContain('明文')
    manager.close()
  })

  it('keeps a legacy niche channel visible while editing its existing profile', () => {
    const legacy: ApiProfile = {
      version: 2,
      id: 'legacy',
      name: '旧 DeepSeek',
      mainApi: 'openai',
      source: 'deepseek',
      url: '',
      key: 'secret',
      secretId: '',
      secretMode: 'stored',
      model: 'deepseek-chat',
      settings: {},
    }
    const manager = openManager({ profiles: [legacy] })
    document.querySelector<HTMLElement>('[data-profile-id="legacy"] .vm-leaf-main')?.click()

    expect([...sourceSelect().options].map((option) => option.value)).toEqual([
      'openai',
      'claude',
      'openrouter',
      'makersuite',
      'custom',
      'deepseek',
    ])
    manager.close()
  })
})
