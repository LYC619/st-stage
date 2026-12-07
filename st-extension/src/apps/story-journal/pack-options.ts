import { normalizeNewvarData, type NewvarData } from '../newvar/config'
import { isSafePath } from '../path-utils'
import type { VariableSchema } from '../newvar/types'
import { importAppearance, type AppearanceData } from '../appearance/pack'
import { record, text } from './model'

export interface PlayExtras { variables?: VariableSchema; appearance?: AppearanceData }
export interface PlayExtraChoice { variables: 'skip' | 'template' | 'merge' | 'replace'; conflicts: 'keep' | 'replace'; appearance: boolean }
export function parsePlayExtras(value: unknown): PlayExtras {
  const raw = record(value), result: PlayExtras = {}
  if (raw.variables !== undefined) {
    const schema = record(raw.variables)
    if (!Array.isArray(schema.variables) || schema.variables.length > 200 || !text(schema.name, 100)) throw new Error('变量模板缺少名称，或定义数量超过 200。')
    const keys = schema.variables.map(value => text(record(value).key, 500))
    if (keys.some(key => !key || !isSafePath(key)) || new Set(keys).size !== keys.length
      || keys.some(key => keys.some(other => other !== key && other.startsWith(`${key}.`)))) throw new Error('变量路径不安全、重复或父子路径相互冲突。')
    if (schema.variables.some(value => !['number', 'string', 'boolean', 'enum'].includes(String(record(value).type)))) throw new Error('变量类型无法识别。')
    const parsed = normalizeNewvarData({ schema }).schema
    if (parsed.variables.length !== keys.length) throw new Error('变量定义不完整，请检查枚举等字段。')
    result.variables = { ...parsed, name: text(schema.name, 100), id: 'play-template', version: 1 }
  }
  if (raw.appearance !== undefined) result.appearance = importAppearance(JSON.stringify(raw.appearance), Object.keys(record(record(raw.appearance).icons)))
  return result
}
export function variableConflicts(current: NewvarData, incoming: VariableSchema): string[] {
  return incoming.variables.filter(row => current.schema.variables.some(old => old.key === row.key || old.key.startsWith(`${row.key}.`) || row.key.startsWith(`${old.key}.`))).map(row => row.key)
}
export function installPlayVariables(current: NewvarData, incoming: VariableSchema, choice: PlayExtraChoice, sourceId: string): NewvarData {
  if (choice.variables === 'skip') return current
  const next = structuredClone(current)
  if (choice.variables === 'template') {
    next.customTemplates = [...next.customTemplates.filter(row => row.id !== sourceId), { id: sourceId, name: incoming.name, description: '来自故事玩法包', variables: structuredClone(incoming.variables) }]
    return next
  }
  next.enabled = false
  if (choice.variables === 'replace') { next.schema = { ...structuredClone(incoming), id: sourceId }; return next }
  const conflict = (a: string, b: string) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
  const additions = incoming.variables.filter(row => choice.conflicts === 'replace' || !current.schema.variables.some(old => conflict(old.key, row.key)))
  next.schema.variables = [...current.schema.variables.filter(old => !additions.some(row => conflict(old.key, row.key))), ...structuredClone(additions)]
  next.schema.version++
  return next
}
