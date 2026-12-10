/**
 * 点号路径的嵌套读写工具（纯函数，无 DOM 依赖）。
 * 变量树视图、MVU 数据层、新变量引擎共用；抽出以便核心逻辑不依赖视图模块。
 */

const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor'])

function parsePath(path: string): string[] | null {
  const segments = path.split('.')
  return segments.some((segment) => segment.length === 0 || FORBIDDEN_PATH_SEGMENTS.has(segment))
    ? null
    : segments
}

export function isSafePath(path: string): boolean {
  return parsePath(path) !== null
}

export function splitPath(path: string): string[] {
  return parsePath(path) ?? []
}

export function getNested(obj: Record<string, unknown>, path: string): unknown {
  const segments = parsePath(path)
  if (!segments) return undefined
  let cur: unknown = obj
  for (const seg of segments) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[seg]
  }
  return cur
}

const ARRAY_INDEX = /^(?:0|[1-9]\d*)$/
const MAX_ARRAY_INDEX = 10_000

/**
 * 写入嵌套路径。中间节点为数组时沿用原数组（下一段须是合理范围内的数字下标），
 * 不再把数组整体替换成 `{}` 而静默丢失其余元素。
 * @returns 是否写入；路径不安全或数组下标非法/越界时返回 false 且不修改对象。
 */
export function setNested(obj: Record<string, unknown>, path: string, value: unknown): boolean {
  const segs = parsePath(path)
  if (!segs || segs.length === 0) return false
  // 先只读校验整条路径，避免中途失败留下半截写入
  let probe: unknown = obj
  for (let i = 0; i < segs.length - 1; i++) {
    probe = probe != null && typeof probe === 'object' ? (probe as Record<string, unknown>)[segs[i]] : undefined
    if (Array.isArray(probe)) {
      const seg = segs[i + 1]
      if (!ARRAY_INDEX.test(seg) || Number(seg) > MAX_ARRAY_INDEX) {
        console.warn('[st-stage:path] 拒绝写入：数组下一级不是合法数字下标', path)
        return false
      }
    }
    if (probe == null || typeof probe !== 'object') break
  }
  let cur: Record<string, unknown> = obj
  for (let i = 0; i < segs.length - 1; i++) {
    const seg = segs[i]
    const next = cur[seg]
    if (next == null || typeof next !== 'object') cur[seg] = {}
    cur = cur[seg] as Record<string, unknown>
  }
  cur[segs[segs.length - 1]] = value
  return true
}

export function deleteNested(obj: Record<string, unknown>, path: string): void {
  const segs = parsePath(path)
  if (!segs || segs.length === 0) return
  let cur: unknown = obj
  for (let i = 0; i < segs.length - 1; i++) {
    if (cur == null || typeof cur !== 'object') return
    cur = (cur as Record<string, unknown>)[segs[i]]
  }
  if (cur != null && typeof cur === 'object') delete (cur as Record<string, unknown>)[segs[segs.length - 1]]
}
