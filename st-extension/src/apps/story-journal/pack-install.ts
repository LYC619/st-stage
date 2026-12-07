import type { PhoneAppContext } from '../../../../core/phone-registry'
import { normalizeNewvarData } from '../newvar/config'
import { storyIdentity, StorySwitchedError } from '../shared/chat-metadata'
import type { SettingsSaver } from '../shared/verified-settings'
import { applyAttachmentSnapshot, finishPendingAttachmentRestore } from './chapter-restore'
import { signature } from '../appointments/model'
import { stateOf } from './model'
import { installPlayVariables, type PlayExtraChoice } from './pack-options'
import { applyPlayPack, type PackBinding, type PlayPack } from './packs'
import { readJournal } from './repository'
import type { ChapterAttachments } from './chapter-attachments'

export async function installPlayPack(ctx: PhoneAppContext, pack: PlayPack, bindings: Record<string, PackBinding>, startDate: string,
  choice: PlayExtraChoice, expected: { newvar: string | undefined; appearance: string | undefined }, load?: SettingsSaver) {
  const story = storyIdentity(ctx), variables = !!pack.variables && choice.variables !== 'skip', appearance = !!pack.appearance && choice.appearance
  const requestKey = signature(JSON.stringify([pack, bindings, startDate, choice, expected]))
  if (await finishPendingAttachmentRestore(ctx, requestKey)) return
  const assertReady = () => {
    if (story !== storyIdentity(ctx)) throw new StorySwitchedError()
    const current = ctx.getSettings().apps
    if (variables && JSON.stringify(current.newvar) !== expected.newvar || appearance && JSON.stringify(current.appearance) !== expected.appearance) throw new Error('预览后变量方案或外观已有变化，请重新打开玩法预览。')
  }
  assertReady()
  const mark = await applyPlayPack(ctx, pack, bindings, startDate, variables || appearance)
  if (story !== storyIdentity(ctx)) throw new StorySwitchedError()
  if (!variables && !appearance) return
  const attachments: ChapterAttachments = {}, operationId = `play:${mark}`
  if (variables) attachments.newvar = installPlayVariables(normalizeNewvarData(ctx.getSettings().apps.newvar), pack.variables!, choice, operationId)
  if (appearance) attachments.appearance = pack.appearance
  try {
    await applyAttachmentSnapshot(ctx, { id: operationId, sourceStory: story, state: stateOf(readJournal(ctx)), attachments },
      { wechat: false, newvar: variables, appearance }, load, assertReady, requestKey)
  } catch (error) {
    if (story !== storyIdentity(ctx)) throw error
    throw new Error(`故事条目已加入；变量／外观尚未确认完成。保留当前预览重试不会重复添加条目。${(error as Error).message}`, { cause: error })
  }
}
