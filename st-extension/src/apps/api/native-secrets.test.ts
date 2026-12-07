import { describe, expect, it, vi } from 'vitest'
import { refreshNativeSecretState } from './native-secrets'

describe('native secret state synchronization', () => {
  it('reads the replacement live export after the native refresh completes', async () => {
    const native = {
      secret_state: {} as Record<string, unknown>,
      async readSecretState() { this.secret_state = { api_key_openai: [{ id: 'new-id', active: true }] } },
    }
    await expect(refreshNativeSecretState('api_key_openai', 'new-id', async () => native)).resolves.toBeUndefined()
  })

  it('detects native readSecretState swallowing a refresh failure and leaving an old active slot', async () => {
    const native = { secret_state: { api_key_openai: [{ id: 'old-id', active: true }] }, readSecretState: vi.fn(async () => {}) }
    await expect(refreshNativeSecretState('api_key_openai', 'new-id', async () => native)).rejects.toThrow('密钥已保存，但酒馆未能刷新密钥状态')
  })

  it('supports the legacy boolean state only when the backend did not return a multi-secret ID', async () => {
    const native = { secret_state: { api_key_custom: true }, readSecretState: vi.fn(async () => {}) }
    await expect(refreshNativeSecretState('api_key_custom', '', async () => native)).resolves.toBeUndefined()
    await expect(refreshNativeSecretState('api_key_custom', 'new-id', async () => native)).rejects.toThrow('密钥已保存')
  })

  it('reports an unavailable native module without silently continuing', async () => {
    await expect(refreshNativeSecretState('api_key_custom', '', async () => { throw new Error('missing module') })).rejects.toThrow('请刷新页面后重试')
  })
})
