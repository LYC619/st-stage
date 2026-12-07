interface NativeSecretsModule {
  readSecretState?: () => Promise<void>
  secret_state?: Record<string, unknown>
}

async function loadNativeSecrets(): Promise<NativeSecretsModule> {
  const url = '/scripts/secrets.js'
  return import(/* webpackIgnore: true */ /* @vite-ignore */ url)
}

/** Refresh the host's live module binding; changing a context copy cannot unblock its connect handler. */
export async function refreshNativeSecretState(
  secretKey: string,
  writtenId: string,
  load: () => Promise<NativeSecretsModule> = loadNativeSecrets,
): Promise<void> {
  try {
    const native = await load()
    if (typeof native.readSecretState !== 'function') throw new Error('酒馆未提供密钥状态刷新接口')
    await native.readSecretState()
    // ST 1.18 catches read failures internally. Verify the new active ID through
    // its live export so a stale cached slot cannot make the switch look successful.
    const slot = native.secret_state?.[secretKey]
    const ready = Array.isArray(slot)
      ? slot.some(entry => entry && typeof entry === 'object' && entry.active === true && (!writtenId || entry.id === writtenId))
      : slot === true && !writtenId // Older single-secret hosts expose booleans.
    if (!ready) throw new Error('酒馆密钥状态未包含本次保存的密钥')
  } catch (error) {
    throw new Error('密钥已保存，但酒馆未能刷新密钥状态。请刷新页面后重试。', { cause: error })
  }
}
