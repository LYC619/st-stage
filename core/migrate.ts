/**
 * 设置存储迁移：把任意历史版本的持久化对象升级到当前 SETTINGS_VERSION。
 * 两端适配器 loadSettings 统一调用，保证旧用户升级插件后数据不丢、字段齐全。
 *
 * v1 → v2：
 * - 补 settingsVersion / renderInlineImages / imageHost 字段
 * - sprite.url 为图床 URL 时反推 code（URL 最后一段文件名）
 * - tag / 包名过 naming.ts 清洗（清洗后为空或重复的条目原样保留 tag，不静默丢图）
 * v2 → v3：
 * - 补 overlayHidden / recentFloors / spriteCount 字段
 * - 绑定 packId → packIds（形状迁移，幂等：已是 packIds 的原样保留）
 * - 立绘 outfit / 包 roleName·outfit 保留
 * v3 → v4：
 * - 补 galleryFoldByRole 字段
 * - 规范化图库提示、服装备注、来源标识与立绘标签
 * v4 → v5：
 * - multiRolePromptMode 默认值改为 repeat（自动精简）；
 *   v4 及更早存档里的 full 是旧默认值而非用户主动选择，一次性迁为 repeat，
 *   v5 起存档里的 full 视为用户选择原样保留
 * v5 → v6：
 * - galleryFoldByRole 的旧默认 false 一次性迁为 true
 * - 增加同 ID 预设覆盖层，并精确迁移旧“（本地）”副本
 * v6 → v7：
 * - 增加图包用途与包级自定义标签，旧包缺省按立绘处理
 */

import type {
  CharacterBinding,
  PluginSettings,
  PresetPackOverride,
  SpritePack,
} from './types'
import {
  createDefaultSettings,
  INJECTION_DEPTH_MAX,
  INJECTION_DEPTH_MIN,
  PROMPT_BUDGET_MAX,
  PROMPT_BUDGET_MIN,
  RECENT_FLOORS_MAX,
  RECENT_FLOORS_MIN,
  SETTINGS_VERSION,
  SPRITE_COUNT_MAX,
  SPRITE_COUNT_MIN,
  SPRITE_OPACITY_MAX,
  SPRITE_OPACITY_MIN,
} from './types'
import { normalizeTag, sanitizePackName } from './naming'
import { extractImageCode } from './share-code'
import {
  normalizeLabels,
  normalizeInventoryPrompt,
  normalizeNote,
  normalizeOutfitNotes,
  normalizePackKind,
} from './sprite-metadata'
import {
  getPresetPacks,
  presetSpriteKey,
  sanitizePresetOverrides,
} from './presets'
import { isSafeLocalUserImagePath } from './sprite-store'
import { isKnownBuiltinTemplate } from './prompt-builder'

/** 判断持久化对象是否需要迁移 */
export function needsMigration(saved: unknown): boolean {
  if (!saved || typeof saved !== 'object') return false
  return (saved as Partial<PluginSettings>).settingsVersion !== SETTINGS_VERSION
}

/**
 * 迁移入口：任意历史版本 → 当前版本。
 * 输入不可信（可能是手改过的 JSON），逐字段容错，异常字段回退默认值。
 */
export function migrateSettings(saved: unknown): PluginSettings {
  const defaults = createDefaultSettings()
  if (!saved || typeof saved !== 'object') return defaults
  const raw = saved as Partial<PluginSettings>
  const savedVersion =
    typeof raw.settingsVersion === 'number' && Number.isFinite(raw.settingsVersion)
      ? raw.settingsVersion
      : 0

  const migrated: PluginSettings = {
    settingsVersion: SETTINGS_VERSION,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
    hideTagInMessage:
      typeof raw.hideTagInMessage === 'boolean' ? raw.hideTagInMessage : defaults.hideTagInMessage,
    spriteDisplayMode:
      raw.spriteDisplayMode === 'overlay' ||
      raw.spriteDisplayMode === 'inline' ||
      raw.spriteDisplayMode === 'both'
        ? raw.spriteDisplayMode
        : defaults.spriteDisplayMode,
    renderInlineImages:
      typeof raw.renderInlineImages === 'boolean'
        ? raw.renderInlineImages
        : defaults.renderInlineImages,
    imageHost:
      typeof raw.imageHost === 'string' && /^https?:\/\//.test(raw.imageHost)
        ? raw.imageHost
        : defaults.imageHost,
    overlay: migrateOverlay(raw.overlay, defaults.overlay),
    overlayHidden:
      typeof raw.overlayHidden === 'boolean' ? raw.overlayHidden : defaults.overlayHidden,
    spriteOpacity:
      typeof raw.spriteOpacity === 'number' && Number.isFinite(raw.spriteOpacity)
        ? Math.min(SPRITE_OPACITY_MAX, Math.max(SPRITE_OPACITY_MIN, Math.round(raw.spriteOpacity)))
        : defaults.spriteOpacity,
    recentFloors:
      typeof raw.recentFloors === 'number' && Number.isFinite(raw.recentFloors)
        ? Math.min(RECENT_FLOORS_MAX, Math.max(RECENT_FLOORS_MIN, Math.round(raw.recentFloors)))
        : defaults.recentFloors,
    phone: migratePhone(raw.phone, defaults.phone),
    showPhone: typeof raw.showPhone === 'boolean' ? raw.showPhone : defaults.showPhone,
    autoSwitch: typeof raw.autoSwitch === 'boolean' ? raw.autoSwitch : defaults.autoSwitch,
    autoSwitchSeconds:
      typeof raw.autoSwitchSeconds === 'number' && Number.isFinite(raw.autoSwitchSeconds)
        ? Math.min(60, Math.max(1, Math.round(raw.autoSwitchSeconds)))
        : defaults.autoSwitchSeconds,
    multiRole: typeof raw.multiRole === 'boolean' ? raw.multiRole : defaults.multiRole,
    multiRolePromptMode:
      raw.multiRolePromptMode === 'repeat'
        ? 'repeat'
        : raw.multiRolePromptMode === 'full' && savedVersion >= 5
          ? 'full'
          : defaults.multiRolePromptMode,
    spriteCount:
      typeof raw.spriteCount === 'number' && Number.isFinite(raw.spriteCount)
        ? Math.min(SPRITE_COUNT_MAX, Math.max(SPRITE_COUNT_MIN, Math.round(raw.spriteCount)))
        : defaults.spriteCount,
    injectionDepth:
      typeof raw.injectionDepth === 'number' && Number.isFinite(raw.injectionDepth)
        ? Math.min(INJECTION_DEPTH_MAX, Math.max(INJECTION_DEPTH_MIN, Math.round(raw.injectionDepth)))
        : defaults.injectionDepth,
    promptTemplate:
      typeof raw.promptTemplate === 'string' && !isKnownBuiltinTemplate(raw.promptTemplate)
        ? raw.promptTemplate
        : defaults.promptTemplate,
    promptBudget:
      typeof raw.promptBudget === 'number' && Number.isFinite(raw.promptBudget)
        ? Math.min(PROMPT_BUDGET_MAX, Math.max(PROMPT_BUDGET_MIN, Math.round(raw.promptBudget)))
        : defaults.promptBudget,
    imgbbApiKey: typeof raw.imgbbApiKey === 'string' ? raw.imgbbApiKey : defaults.imgbbApiKey,
    autoUpload: typeof raw.autoUpload === 'boolean' ? raw.autoUpload : defaults.autoUpload,
    galleryFoldByRole:
      savedVersion >= 6 && typeof raw.galleryFoldByRole === 'boolean'
        ? raw.galleryFoldByRole
        : defaults.galleryFoldByRole,
    // 新增字段无需 bump 版本：缺失时取默认（false），老设置读进来就是关闭状态
    approxMatch: typeof raw.approxMatch === 'boolean' ? raw.approxMatch : defaults.approxMatch,
    variableHud: typeof raw.variableHud === 'boolean' ? raw.variableHud : defaults.variableHud,
    packs: Array.isArray(raw.packs) ? raw.packs.flatMap((p) => migratePack(p) ?? []) : [],
    presetOverrides: sanitizePresetOverrides(raw.presetOverrides),
    bindings: Array.isArray(raw.bindings)
      ? raw.bindings.flatMap((b) => migrateBinding(b) ?? [])
      : [],
    apps: raw.apps && typeof raw.apps === 'object' && !Array.isArray(raw.apps) ? raw.apps : {},
  }
  if (savedVersion <= 5) {
    const localCopies = migrateLegacyLocalPresetCopies(
      migrated.packs,
      migrated.bindings,
      migrated.presetOverrides,
    )
    return { ...migrated, ...localCopies }
  }
  return migrated
}

export interface LegacyLocalPresetMigration {
  packs: SpritePack[]
  bindings: CharacterBinding[]
  presetOverrides: Record<string, PresetPackOverride>
}

/**
 * 精确识别旧版“保存本地”生成的副本。任何歧义都保守保留为自定义包。
 * presets 参数用于纯函数测试，生产调用使用当前代码清单。
 */
export function migrateLegacyLocalPresetCopies(
  packs: SpritePack[],
  bindings: CharacterBinding[],
  presetOverrides: Record<string, PresetPackOverride>,
  presets: SpritePack[] = getPresetPacks(),
): LegacyLocalPresetMigration {
  const candidatesByPreset = new Map<string, SpritePack[]>()

  for (const preset of presets) {
    const remoteByKey = new Map(preset.sprites.map((sprite) => [presetSpriteKey(sprite), sprite.url]))
    const candidates = packs.filter((pack) => {
      if (
        pack.name !== `${preset.name}（本地）` ||
        (pack.roleName ?? '') !== (preset.roleName ?? '') ||
        (pack.outfit ?? '') !== (preset.outfit ?? '') ||
        pack.sprites.length !== preset.sprites.length
      ) return false
      const keys = new Set<string>()
      for (const sprite of pack.sprites) {
        const key = presetSpriteKey(sprite)
        if (
          keys.has(key) ||
          remoteByKey.get(key) !== sprite.remoteUrl
        ) return false
        keys.add(key)
      }
      return keys.size === remoteByKey.size
    })
    if (
      candidates.length === 1 &&
      candidates[0].sprites.every((sprite) => isSafeLocalUserImagePath(sprite.url))
    ) candidatesByPreset.set(preset.id, candidates)
  }

  const copyToPreset = new Map<string, string>()
  const nextOverrides: Record<string, PresetPackOverride> = { ...presetOverrides }
  for (const [presetId, [copy]] of candidatesByPreset) {
    copyToPreset.set(copy.id, presetId)
    const existing = nextOverrides[presetId] ?? {}
    nextOverrides[presetId] = {
      ...existing,
      localSprites: {
        ...existing.localSprites,
        ...Object.fromEntries(copy.sprites.map((sprite) => [presetSpriteKey(sprite), sprite.url])),
      },
      ...(copy.updatedAt ? { updatedAt: copy.updatedAt } : {}),
    }
  }

  const migratedBindings = bindings.map((binding) => {
    const packIds: string[] = []
    for (const id of binding.packIds) {
      const nextId = copyToPreset.get(id) ?? id
      if (!packIds.includes(nextId)) packIds.push(nextId)
    }
    return { ...binding, packIds }
  })

  return {
    packs: packs.filter((pack) => !copyToPreset.has(pack.id)),
    bindings: migratedBindings,
    presetOverrides: nextOverrides,
  }
}

function migrateOverlay(
  raw: PluginSettings['overlay'] | undefined,
  fallback: PluginSettings['overlay'],
): PluginSettings['overlay'] {
  if (
    raw &&
    typeof raw.x === 'number' &&
    typeof raw.y === 'number' &&
    typeof raw.width === 'number' &&
    Number.isFinite(raw.x + raw.y + raw.width)
  ) {
    return { x: raw.x, y: raw.y, width: raw.width }
  }
  return fallback
}

function migratePhone(
  raw: PluginSettings['phone'] | undefined,
  fallback: PluginSettings['phone'],
): PluginSettings['phone'] {
  if (
    raw &&
    typeof raw.x === 'number' &&
    typeof raw.y === 'number' &&
    Number.isFinite(raw.x + raw.y)
  ) {
    return { x: raw.x, y: raw.y, open: typeof raw.open === 'boolean' ? raw.open : fallback.open,
      ...(typeof raw.width === 'number' && Number.isFinite(raw.width) ? { width: Math.round(Math.max(280, Math.min(640, raw.width))) } : {}) }
  }
  return fallback
}

/**
 * 单条绑定迁移（形状容错，幂等）：
 * - 旧 { characterName, packId, enabled } → { characterName, packIds:[packId], enabled }
 * - 新 { characterName, packIds:[...], enabled } → 原样（去重、丢弃空串）
 * 无有效 packId 时返回 null（丢弃）。
 */
function migrateBinding(raw: unknown): CharacterBinding | null {
  if (!raw || typeof raw !== 'object') return null
  const b = raw as { characterName?: unknown; packId?: unknown; packIds?: unknown; enabled?: unknown }
  if (typeof b.characterName !== 'string' || !b.characterName) return null
  const ids: string[] = []
  if (Array.isArray(b.packIds)) {
    for (const id of b.packIds) if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id)
  }
  if (typeof b.packId === 'string' && b.packId && !ids.includes(b.packId)) ids.push(b.packId)
  if (ids.length === 0) return null
  return {
    characterName: b.characterName,
    packIds: ids,
    enabled: typeof b.enabled === 'boolean' ? b.enabled : true,
  }
}

/** 单个包迁移；结构完全非法时返回 null（丢弃并由调用方 flatMap 过滤） */
function migratePack(raw: unknown): SpritePack | null {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Partial<SpritePack>
  if (typeof p.id !== 'string' || !p.id || !Array.isArray(p.sprites)) return null

  const name = sanitizePackName(typeof p.name === 'string' ? p.name : '') || '未命名立绘包'
  const sprites = p.sprites.flatMap((s) => {
    if (!s || typeof s.tag !== 'string' || typeof s.url !== 'string' || !s.url) return []
    // 清洗失败（结果为空）时保留原 tag：宁可留下不规范旧 tag，也不静默丢用户的图
    const tag = normalizeTag(s.tag) || s.tag.trim()
    if (!tag) return []
    const code =
      typeof s.code === 'string' && s.code ? s.code : (extractImageCode(s.url) ?? undefined)
    const group = typeof s.group === 'string' ? normalizeTag(s.group) : ''
    const outfit = typeof s.outfit === 'string' ? normalizeTag(s.outfit) : ''
    const remoteUrl =
      typeof s.remoteUrl === 'string' && /^https?:\/\//.test(s.remoteUrl) ? s.remoteUrl : ''
    const labels = normalizeLabels(s.labels)
    return [
      {
        tag,
        url: s.url,
        ...(code ? { code } : {}),
        ...(group ? { group } : {}),
        ...(outfit ? { outfit } : {}),
        ...(remoteUrl ? { remoteUrl } : {}),
        ...(labels.length > 0 ? { labels } : {}),
      },
    ]
  })

  const roleName = typeof p.roleName === 'string' ? normalizeTag(p.roleName) : ''
  const outfit = typeof p.outfit === 'string' ? normalizeTag(p.outfit) : ''
  const kind = normalizePackKind(p.kind)
  const customTags = normalizeLabels(p.customTags)
  const promptNote = normalizeNote(p.promptNote)
  const inventoryPrompt = normalizeInventoryPrompt(p.inventoryPrompt)
  const outfitNotes = normalizeOutfitNotes(p.outfitNotes)
  const sourceStoryKey = typeof p.sourceStoryKey === 'string' ? p.sourceStoryKey.trim() : ''
  return {
    id: p.id,
    name,
    ...(typeof p.author === 'string' && p.author ? { author: p.author } : {}),
    ...(typeof p.description === 'string' && p.description ? { description: p.description } : {}),
    ...(kind ? { kind } : {}),
    ...(customTags.length > 0 ? { customTags } : {}),
    ...(roleName ? { roleName } : {}),
    ...(outfit ? { outfit } : {}),
    ...(promptNote ? { promptNote } : {}),
    ...(inventoryPrompt ? { inventoryPrompt } : {}),
    ...(p.promptNotePlacement === 'before-list' || p.promptNotePlacement === 'after-list'
      ? { promptNotePlacement: p.promptNotePlacement }
      : {}),
    ...(Object.keys(outfitNotes).length > 0 ? { outfitNotes } : {}),
    ...(sourceStoryKey ? { sourceStoryKey } : {}),
    ...(typeof p.coverTag === 'string' && p.coverTag ? { coverTag: p.coverTag } : {}),
    ...(typeof p.updatedAt === 'string' && p.updatedAt ? { updatedAt: p.updatedAt } : {}),
    sprites,
  }
}
