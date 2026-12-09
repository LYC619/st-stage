import type { RendererSettings } from './config'
import type { ComposerInsertResult } from './composer'
import { parseRendererBlocks, type ParsedRendererBlock } from './parser'
import type { RendererBlock, RendererMode } from './types'
import type { CardChoiceMemory } from './choices'
import type { BranchPreview } from './branches'

export interface RendererMount {
  destroy(): void
}

export interface RendererModeDeps {
  getSettings: () => RendererSettings
  /** 把 sprite 地址解析为当前图库中可显示的图片 URL。 */
  resolvePortrait?: (address: string) => string | null
  /** 按 Gal 对话 speaker 解析第一个精确匹配角色图包的封面。 */
  resolveSpeakerPortrait?: (speaker: string) => string | null
  /** 把结构化行动填入 ST 草稿；成功也不自动发送。 */
  insertDraft?: (text: string) => ComposerInsertResult
  /** 战斗模式可注入 RNG，生产环境缺省使用 Math.random。 */
  random?: () => number
  choiceMemory?: CardChoiceMemory
  generateBranches?: (block: Extract<RendererBlock, { mode: 'cards' }>, signal: AbortSignal) => Promise<BranchPreview[]>
}

export type RendererModeFactory<TMode extends RendererMode = RendererMode> = (
  root: HTMLElement,
  block: Extract<RendererBlock, { mode: TMode }>,
  deps: RendererModeDeps,
) => RendererMount

export type RendererModeFactories = {
  [Mode in RendererMode]?: RendererModeFactory<Mode>
}

export interface RendererRuntimeDeps {
  getSettings: () => RendererSettings
  factories: RendererModeFactories
  modeDeps?: RendererModeDeps
  getBlockDeps?: (root: HTMLElement, block: ParsedRendererBlock, index: number) => Partial<RendererModeDeps>
}

export interface RendererRuntime {
  processMessage(root: HTMLElement): void
  reprocessAll(scope?: ParentNode): void
  dispose(): void
}

interface MountedBlockState {
  mount: RendererMount
  marker: HTMLElement
  source: HTMLElement
  container: HTMLElement
  mode: RendererMode
  destroyed: boolean
  isCurrent?: () => boolean
}

interface MountedState {
  mounts: MountedBlockState[]
  snapshot: DomSnapshot[]
  outsideSignature: string
}

interface DomSnapshot {
  node: Node
  value: string | null
  children: DomSnapshot[]
}

/** 保存原节点与结构，Range 提取/拆分后仍能还原其事件监听和宿主引用。 */
function snapshotNode(node: Node): DomSnapshot {
  return { node, value: node.nodeValue, children: Array.from(node.childNodes, snapshotNode) }
}

function restoreNode(snapshot: DomSnapshot): Node {
  const { node, value, children } = snapshot
  if (node instanceof Element) node.replaceChildren(...children.map(restoreNode))
  else node.nodeValue = value
  return node
}

interface TextBoundary {
  node: Text
  offset: number
}

const RENDERER_CLASS = 'st-stage-renderer'
const SOURCE_CLASS = 'st-stage-render-source'
const MARKER_CLASS = 'st-stage-render-marker'

/** 判断当前模式是否被用户设置启用。 */
function isModeEnabled(settings: RendererSettings, mode: RendererMode): boolean {
  if (mode === 'gal') return settings.galEnabled
  if (mode === 'cards') return settings.cardsEnabled
  return settings.battleEnabled
}

/** 在文本节点序列中定位 textContent 的字符偏移。 */
function findTextBoundary(root: HTMLElement, target: number): TextBoundary | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let consumed = 0
  let last: Text | null = null
  let current: Node | null
  while ((current = walker.nextNode())) {
    const node = current as Text
    const length = node.data.length
    if (target <= consumed + length) return { node, offset: target - consumed }
    consumed += length
    last = node
  }
  return target === consumed && last ? { node: last, offset: last.data.length } : null
}

/** 按原始消息偏移把协议块包进 hidden 元素；找不到精确文本时不改 DOM。 */
function hideSourceBlock(root: HTMLElement, parsed: ParsedRendererBlock): HTMLElement | null {
  const text = root.textContent ?? ''
  if (text.slice(parsed.start, parsed.end) !== parsed.raw) return null
  const start = findTextBoundary(root, parsed.start)
  const end = findTextBoundary(root, parsed.end)
  if (!start || !end) return null
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  const source = document.createElement('span')
  source.className = SOURCE_CLASS
  source.hidden = true
  source.append(range.extractContents())
  range.insertNode(source)
  return source
}

/** 序列化 renderer 容器之外的 DOM，用于识别 ST 的迟到增量更新。 */
function outsideSignature(root: HTMLElement, mounts: MountedBlockState[]): string {
  const holder = document.createElement('div')
  const owned = new Set<Node>(mounts.flatMap((state) => [state.marker, state.container]))
  for (const node of Array.from(root.childNodes)) {
    if (!owned.has(node)) holder.append(node.cloneNode(true))
  }
  return holder.innerHTML
}

/** 判断消息外部 DOM 自挂载后是否仍未被 ST 改写。 */
function stillOwnsDom(root: HTMLElement, state: MountedState): boolean {
  return state.mounts.every((mount) => mount.marker.parentNode === root && mount.container.parentNode === root)
    && outsideSignature(root, state.mounts) === state.outsideSignature
}

/** 安全调用模式清理，单个模式异常不能阻断其他楼层恢复。 */
function destroyMount(state: MountedBlockState): void {
  if (state.destroyed) return
  state.destroyed = true
  try {
    state.mount.destroy()
  } catch (error) {
    // 第三方模式工厂的清理异常不能破坏平台生命周期。
    console.warn('[st-stage:renderer] 模式清理失败', error)
  }
}

/** 创建拥有消息渲染 DOM 和模式实例生命周期的 runtime。 */
export function createRendererRuntime(deps: RendererRuntimeDeps): RendererRuntime {
  const states = new WeakMap<HTMLElement, MountedState>()
  const mountedRoots = new Set<HTMLElement>()
  const modeDeps = deps.modeDeps ?? { getSettings: deps.getSettings }
  let disposed = false

  /** 销毁单楼层实例；DOM 仍由本 runtime 持有时用快照恢复。 */
  function cleanupRoot(root: HTMLElement): void {
    const state = states.get(root)
    if (!state) return
    for (const mount of state.mounts) destroyMount(mount)
    if (stillOwnsDom(root, state)) {
      root.replaceChildren(...state.snapshot.map(restoreNode))
    } else {
      for (const mount of state.mounts) {
        mount.marker.remove()
        mount.container.remove()
        if (root.contains(mount.source)) mount.source.replaceWith(...Array.from(mount.source.childNodes))
      }
    }
    states.delete(root)
    mountedRoots.delete(root)
  }

  /** 回收已被 ST 从文档移除的楼层，释放模式控制器和强引用。 */
  function pruneDetachedRoots(): void {
    for (const root of Array.from(mountedRoots)) {
      if (!root.isConnected) cleanupRoot(root)
    }
  }

  /** 解析并挂载一个 AI 消息楼层。 */
  function processMessage(root: HTMLElement): void {
    if (disposed) return
    pruneDetachedRoots()
    if (!root.isConnected) return
    const settings = deps.getSettings()
    const current = states.get(root)
    if (
      current
      && stillOwnsDom(root, current)
      && settings.enabled
      && current.mounts.every((mount) => isModeEnabled(settings, mount.mode))
      && current.mounts.every((mount) => !mount.isCurrent || mount.isCurrent())
    ) return
    if (current) cleanupRoot(root)
    const message = root.closest('.mes')
    if (message?.getAttribute('is_user') === 'true' || message?.getAttribute('is_system') === 'true') return
    if (!settings.enabled) return
    const snapshot = Array.from(root.childNodes, snapshotNode)
    const prepared: Array<{
      parsed: ParsedRendererBlock
      container: HTMLElement
      mount: RendererMount
      isCurrent?: () => boolean
    }> = []
    for (const [index, parsed] of parseRendererBlocks(root.textContent ?? '').entries()) {
      if (!isModeEnabled(settings, parsed.block.mode)) continue
      const factory = deps.factories[parsed.block.mode] as RendererModeFactory | undefined
      if (!factory) continue
      const container = document.createElement('section')
      container.className = RENDERER_CLASS
      try {
        const blockDeps = { ...modeDeps, ...deps.getBlockDeps?.(root, parsed, index) }
        const mount = factory(container, parsed.block, blockDeps)
        if (!mount || typeof mount.destroy !== 'function') continue
        prepared.push({ parsed, container, mount, isCurrent: blockDeps.choiceMemory?.isCurrent })
      } catch (err) {
        console.warn('[st-stage:renderer] 渲染块挂载失败，保留原文:', parsed.block.mode, err)
        continue
      }
    }
    if (prepared.length === 0) return

    const mounts: MountedBlockState[] = []
    for (const item of [...prepared].reverse()) {
      const source = (() => {
        try {
          return hideSourceBlock(root, item.parsed)
        } catch {
          return null
        }
      })()
      if (!source) {
        try { item.mount.destroy() } catch { /* 清理异常不阻断兄弟块挂载。 */ }
        continue
      }
      const marker = document.createElement('span')
      marker.className = MARKER_CLASS
      marker.hidden = true
      mounts.unshift({
        mount: item.mount,
        marker,
        source,
        container: item.container,
        mode: item.parsed.block.mode,
        destroyed: false,
        isCurrent: item.isCurrent,
      })
    }
    if (mounts.length === 0) return
    for (const mount of mounts) root.append(mount.marker, mount.container)
    states.set(root, { mounts, snapshot, outsideSignature: outsideSignature(root, mounts) })
    mountedRoots.add(root)
  }

  /** 先恢复所有旧实例，再处理当前文档或指定范围内的消息。 */
  function reprocessAll(scope: ParentNode = document): void {
    if (disposed) return
    for (const root of Array.from(mountedRoots)) cleanupRoot(root)
    const roots: HTMLElement[] = []
    if (scope instanceof HTMLElement && scope.matches('.mes_text')) roots.push(scope)
    for (const root of Array.from(scope.querySelectorAll<HTMLElement>('.mes_text'))) roots.push(root)
    for (const root of roots) processMessage(root)
  }

  /** 幂等销毁全部模式实例并恢复仍由 runtime 持有的原始 DOM。 */
  function dispose(): void {
    if (disposed) return
    for (const root of Array.from(mountedRoots)) cleanupRoot(root)
    disposed = true
  }

  return { processMessage, reprocessAll, dispose }
}
