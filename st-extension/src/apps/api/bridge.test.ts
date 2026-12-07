// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyProfile, fetchModels, getApiHostContext, readConnection } from './bridge'
import type { ApiProfile } from './core'
import { refreshNativeSecretState } from './native-secrets'

vi.mock('./native-secrets', () => ({ refreshNativeSecretState: vi.fn() }))

const profile = (over: Partial<ApiProfile> = {}): ApiProfile => ({ version: 2, id: 'p', name: '自定义', mainApi: 'openai', source: 'custom', url: 'https://example.com/v1', key: 'secret', secretId: 'sid', secretMode: 'stored', model: 'model-a', settings: { custom_include_body: 'top_k: 20' }, ...over })
const response = (ok: boolean, body: unknown = {}, status = ok ? 200 : 401): Response => ({ ok, status, json: async () => body }) as Response

function installST(settings: Record<string, unknown> = {}): Record<string, unknown> {
  const context = { mainApi: 'openai', onlineStatus: 'connected', chatCompletionSettings: { chat_completion_source: 'custom', custom_url: 'https://old/v1', custom_model: 'old', ...settings }, getRequestHeaders: () => ({ 'Content-Type': 'application/json' }), saveSettingsDebounced: vi.fn() }
  Object.defineProperty(window, 'SillyTavern', { configurable: true, value: { getContext: () => context } })
  return context.chatCompletionSettings
}

beforeEach(() => {
  vi.mocked(refreshNativeSecretState).mockReset().mockResolvedValue(undefined)
  document.body.innerHTML = '<select id="main_api"><option value="openai">openai</option></select><select id="chat_completion_source"><option value="custom">custom</option></select><input id="custom_api_url_text"><input id="custom_model_id"><input id="api_key_custom"><button id="api_button_openai"></button>'
})
afterEach(() => { vi.unstubAllGlobals(); document.body.textContent = ''; Reflect.deleteProperty(window, 'SillyTavern') })

describe('SillyTavern bridge', () => {
  it('refreshes the host secret state before its first official-provider connection without a second write', async () => {
    const settings = installST({ chat_completion_source: 'openai', openai_model: 'gpt-test' })
    Object.assign(getApiHostContext()!, { onlineStatus: 'no_connection' })
    document.body.innerHTML = '<select id="main_api"><option value="openai">openai</option></select><select id="chat_completion_source"><option value="openai">openai</option></select><select id="model_openai_select"><option value="gpt-test">gpt-test</option></select><input id="api_key_openai" value="stale-key"><button id="api_button_openai"></button>'
    let hasNativeSecret = false
    vi.mocked(refreshNativeSecretState).mockImplementation(async () => { hasNativeSecret = true })
    const write = vi.fn(async () => response(true, { id: 'new-secret' }))
    vi.stubGlobal('fetch', write)
    const connect = vi.fn(() => {
      // ST 1.18 onConnectButtonClick returns before requesting status if its live
      // secret_state has no slot and the cleared input provides no key to write.
      expect(document.querySelector<HTMLInputElement>('#api_key_openai')!.value).toBe('')
      if (hasNativeSecret) Object.assign(getApiHostContext()!, { onlineStatus: 'connected' })
    })
    document.querySelector('#api_button_openai')!.addEventListener('click', connect)
    await expect(applyProfile(profile({ source: 'openai', url: '', model: 'gpt-test' }))).resolves.toMatchObject({ online: true })
    expect(refreshNativeSecretState).toHaveBeenCalledWith('api_key_openai', 'new-secret')
    expect(write).toHaveBeenCalledOnce()
    expect(connect).toHaveBeenCalledOnce()
    expect(settings.openai_model).toBe('gpt-test')
  })

  it('stops connecting and reports a host secret refresh failure', async () => {
    installST()
    vi.stubGlobal('fetch', vi.fn(async () => response(true, { id: 'new-id' })))
    vi.mocked(refreshNativeSecretState).mockRejectedValue(new Error('密钥状态未刷新'))
    const clicked = vi.fn()
    document.querySelector('#api_button_openai')!.addEventListener('click', clicked)
    await expect(applyProfile(profile())).rejects.toThrow('密钥状态未刷新')
    expect(clicked).not.toHaveBeenCalled()
  })
  it('preserves the native bypass status instead of claiming a validated connection', async () => {
    installST()
    Object.assign(getApiHostContext()!, { onlineStatus: 'Status check bypassed' })
    await expect(readConnection({ withSecret: false })).resolves.toMatchObject({ online: true, statusText: 'Status check bypassed' })
  })
  it('imports URL, model and readable key through /api/secrets/find', async () => {
    installST(); vi.stubGlobal('fetch', vi.fn(async () => response(true, { value: 'readable-key' })))
    await expect(readConnection()).resolves.toMatchObject({ mainApi: 'openai', source: 'custom', url: 'https://old/v1', model: 'old', key: 'readable-key', secretMode: 'read' })
  })

  it('skips the secrets round trip when the caller does not need the key', async () => {
    installST(); const fetchMock = vi.fn(async () => response(true, { value: 'readable-key' })); vi.stubGlobal('fetch', fetchMock)
    // 首屏只显示「当前连接」，不需要密钥。带上就是一次网络往返挡住整个 API App 的第一帧。
    await expect(readConnection({ withSecret: false })).resolves.toMatchObject({ mainApi: 'openai', url: 'https://old/v1', model: 'old', key: '', secretMode: 'unavailable' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not re-read the secret on every connection re-verification poll', async () => {
    const settings = installST({ custom_model: '' })
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => { calls.push(String(input)); return response(true) }))
    document.querySelector('#api_button_openai')?.addEventListener('click', () => { settings.custom_model = 'model-a' })
    await applyProfile(profile())
    // 一次 write（应用档案），回验轮询不得再打 find：8 秒 / 120ms 最多 66 次多余请求。
    expect(calls.filter((url) => url.includes('/api/secrets/find'))).toHaveLength(0)
    expect(calls.filter((url) => url.includes('/api/secrets/write'))).toHaveLength(1)
  })

  it('writes key, URL, model and settings before connecting without leaving plaintext in #api_key_*', async () => {
    const settings = installST(); const clicked = vi.fn(); document.querySelector('#api_button_openai')?.addEventListener('click', clicked)
    ;(document.querySelector('#api_key_custom') as HTMLInputElement).value = 'stale-dom-key'
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => { calls.push(`${input}:${String(init?.body)}`); return response(true, { id: 'new-id' }) }))
    await applyProfile(profile())
    expect(calls[0]).toContain('/api/secrets/write')
    expect(calls[0]).toContain('"id":"sid"')
    expect(settings).toMatchObject({ custom_url: 'https://example.com/v1', custom_model: 'model-a', custom_include_body: 'top_k: 20' })
    expect((document.querySelector('#custom_api_url_text') as HTMLInputElement).value).toBe('https://example.com/v1')
    expect((document.querySelector('#api_key_custom') as HTMLInputElement).value).toBe('')
    expect(clicked).toHaveBeenCalledOnce()
    await expect(readConnection()).resolves.toMatchObject({ model: 'model-a', online: true })
  })

  it.each([
    ['openai', 'openai_model', 'model_openai_select', 'api_key_openai'],
    ['claude', 'claude_model', 'model_claude_select', 'api_key_claude'],
    ['openrouter', 'openrouter_model', 'model_openrouter_select', 'api_key_openrouter'],
    ['makersuite', 'google_model', 'model_google_select', 'api_key_makersuite'],
    ['deepseek', 'deepseek_model', 'model_deepseek_select', 'api_key_deepseek'],
    ['groq', 'groq_model', 'model_groq_select', 'api_key_groq'],
    ['mistralai', 'mistralai_model', 'model_mistralai_select', 'api_key_mistralai'],
    ['cohere', 'cohere_model', 'model_cohere_select', 'api_key_cohere'],
    ['xai', 'xai_model', 'model_xai_select', 'api_key_xai'],
  ])('writes the %s key to backend secrets and clears DOM input so ST connect never double-writes', async (source, modelField, modelSelector, secretKey) => {
    const settings = installST({ chat_completion_source: source, [modelField]: 'old' })
    document.body.innerHTML = [
      '<select id="main_api"><option value="openai">openai</option></select>',
      `<select id="chat_completion_source"><option value="${source}">${source}</option></select>`,
      `<select id="${modelSelector}"><option value="model-next">model-next</option></select>`,
      `<input id="${secretKey}" value="dirty">`,
      '<button id="api_button_openai"></button>',
    ].join('')
    const writes: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/write')) writes.push(String(init?.body))
      return response(true, { id: 'written-id' })
    }))

    await applyProfile(profile({ source, url: '', model: 'model-next', secretId: '' }))

    expect(settings).toMatchObject({ chat_completion_source: source, [modelField]: 'model-next' })
    expect(writes[0]).toContain(`"key":"${secretKey}"`)
    expect(writes[0]).toContain('"value":"secret"')
    expect((document.querySelector(`#${secretKey}`) as HTMLInputElement).value).toBe('')
  })

  it('connects once to load a delayed model option, then selects it and reconnects', async () => {
    const settings = installST({ chat_completion_source: 'openai', openai_model: 'none' })
    document.body.innerHTML = '<select id="main_api"><option value="openai">openai</option></select><select id="chat_completion_source"><option value="openai">openai</option></select><select id="model_openai_select"><option value="none">NONE</option></select><input id="api_key_openai"><button id="api_button_openai"></button>'
    vi.stubGlobal('fetch', vi.fn(async () => response(true)))
    const button = document.querySelector('#api_button_openai')!
    let clicks = 0
    button.addEventListener('click', () => {
      clicks += 1
      if (clicks === 1) setTimeout(() => {
        const select = document.querySelector<HTMLSelectElement>('#model_openai_select')!
        select.add(new Option('gpt-test', 'gpt-test'))
      }, 30)
    })
    const connected = await applyProfile(profile({ source: 'openai', url: '', model: 'gpt-test' }))
    expect(clicks).toBe(2)
    expect((document.querySelector('#model_openai_select') as HTMLSelectElement).value).toBe('gpt-test')
    expect(settings).toMatchObject({ openai_model: 'gpt-test' })
    expect(connected.model).toBe('gpt-test')
  })

  it('falls back to the legacy secret slot when secret-id write is rejected', async () => {
    installST(); const bodies: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => { bodies.push(String(init?.body)); return response(bodies.length > 1) }))
    await applyProfile(profile())
    expect(bodies.length).toBeGreaterThanOrEqual(2)
    expect(bodies[0]).toContain('"id":"sid"')
    expect(bodies[1]).not.toContain('"id":"sid"')
  })

  it('probes /models directly first even when ST secret slot is readable, keeping unsaved draft keys out of secrets.json', async () => {
    installST()
    const secretCalls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/secrets/')) { secretCalls.push(url); return response(true, { value: 'original' }) }
      if (url === 'https://example.com/v1/models') return response(true, { data: [{ id: 'direct-first' }] })
      return response(false, {}, 404)
    }))
    await expect(fetchModels(profile({ key: 'unsaved-draft-key' }))).resolves.toEqual(['direct-first'])
    expect(secretCalls).toEqual([])
  })

  it('surfaces direct /models 401 and empty model errors immediately instead of masking them as key-slot warnings', async () => {
    installST()
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === 'https://example.com/v1/models') {
        return response(false, { error: { message: 'Invalid API key provided' } }, 401)
      }
      return response(false)
    }))
    await expect(fetchModels(profile({ key: 'bad-key' }))).rejects.toThrow('Invalid API key provided')
  })

  it('rotates back to active secret ID and deletes temporary secret ID when CORS forces fallback to /status', async () => {
    installST()
    const events: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === 'https://example.com/v1/models') throw new TypeError('CORS blocked')
      if (url.endsWith('/api/secrets/read')) {
        return response(true, { api_key_custom: [{ id: 'orig-uuid', active: true }] })
      }
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, string> : {}
      if (url.endsWith('/api/secrets/write')) {
        events.push(`write:${body.value}`)
        return response(true, { id: 'temp-uuid' })
      }
      if (url.endsWith('/api/secrets/rotate')) {
        events.push(`rotate:${body.id}`)
        return response(true)
      }
      if (url.endsWith('/api/secrets/delete')) {
        events.push(`delete:${body.id}`)
        return response(true)
      }
      if (url.endsWith('/status')) {
        events.push(`status:${body.custom_url}`)
        return response(true, { data: [{ id: 'model-z' }] })
      }
      return response(false, {}, 404)
    }))
    await expect(fetchModels(profile({ key: 'temporary' }))).resolves.toEqual(['model-z'])
    expect(events).toEqual([
      'write:temporary',
      'status:https://example.com/v1',
      'rotate:orig-uuid',
      'delete:temp-uuid',
    ])
  })

  it('falls back to legacy /find + /write restoration when /api/secrets/read is unavailable', async () => {
    installST(); const events: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === 'https://example.com/v1/models') throw new TypeError('CORS blocked')
      if (url.endsWith('/read')) return response(false, {}, 404)
      if (url.endsWith('/find')) return response(true, { value: 'original' })
      const body = JSON.parse(String(init?.body)) as { value?: string; custom_url?: string }
      if (url.endsWith('/write')) { events.push(`key:${body.value}`); return response(true, {}) }
      events.push(`status:${body.custom_url}`); return response(true, { data: [{ id: 'model-legacy' }] })
    }))
    await expect(fetchModels(profile({ key: 'temporary' }))).resolves.toEqual(['model-legacy'])
    expect(events).toEqual(['key:temporary', 'status:https://example.com/v1', 'key:original'])
  })

  it('rejects model discovery for providers without model enumeration', async () => {
    installST()
    await expect(fetchModels(profile({ source: 'openai', url: '' }))).rejects.toThrow('不支持自动获取模型')
  })
})
