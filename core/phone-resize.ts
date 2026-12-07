/** Width handle keeps resizing separate from navigation and floating-button dragging. */
export function installPhoneResize(shell: HTMLElement, options: {
  current: () => number; limits: () => { min: number; max: number }; change: (width: number, persist: boolean) => void
}) {
  const handle = document.createElement('div'); handle.className = 'so-phone-resize'; handle.tabIndex = 0
  handle.setAttribute('role', 'slider'); handle.setAttribute('aria-label', '调整手机宽度'); handle.title = '拖动调整宽度；左右方向键微调，Home / End 最窄 / 最宽'
  handle.setAttribute('aria-orientation', 'horizontal'); shell.append(handle)
  let cancelDrag = () => {}
  const clamp = (value: number) => { const { min, max } = options.limits(); return Math.round(Math.max(min, Math.min(max, value))) }
  function refresh() {
    const { min, max } = options.limits()
    handle.setAttribute('aria-valuemin', String(min)); handle.setAttribute('aria-valuemax', String(max)); handle.setAttribute('aria-valuenow', String(Math.round(options.current())))
    handle.setAttribute('aria-valuetext', `${Math.round(options.current())} 像素`)
  }
  handle.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return
    cancelDrag(); event.preventDefault(); event.stopPropagation(); handle.focus({ preventScroll: true })
    const before = options.current(), start = event.clientX, pointer = event.pointerId
    let width = before
    const move = (event: PointerEvent) => { if (event.pointerId === pointer) { width = clamp(before + event.clientX - start); options.change(width, false); refresh() } }
    const finish = (event: PointerEvent) => { if (event.pointerId === pointer) { remove(); options.change(width, true); refresh() } }
    const cancel = () => { remove(); options.change(before, false); refresh() }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel() } }
    const remove = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', finish); window.removeEventListener('pointercancel', cancel); window.removeEventListener('keydown', escape, true); cancelDrag = () => {}
    }
    cancelDrag = cancel
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', finish); window.addEventListener('pointercancel', cancel); window.addEventListener('keydown', escape, true)
  }
  handle.onkeydown = event => {
    const limits = options.limits(), step = event.shiftKey ? 40 : 10
    const value = event.key === 'ArrowLeft' ? options.current() - step : event.key === 'ArrowRight' ? options.current() + step : event.key === 'Home' ? limits.min : event.key === 'End' ? limits.max : undefined
    if (value === undefined) return
    event.preventDefault(); event.stopPropagation(); options.change(clamp(value), true); refresh()
  }
  refresh()
  return { refresh, destroy() { cancelDrag(); handle.remove() } }
}
