// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { installPhoneResize } from './phone-resize'
it('clamps keyboard width to the viewport and persists the accepted value', () => {
  const shell = document.createElement('div'); let width = 320
  const change = vi.fn((value: number) => { width = value })
  const resize = installPhoneResize(shell, { current: () => width, limits: () => ({ min: 280, max: 374 }), change })
  const handle = shell.querySelector<HTMLElement>('[role=slider]')!
  handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' })); expect(change).toHaveBeenLastCalledWith(374, true)
  handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })); expect(width).toBe(374)
  handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true })); expect(width).toBe(334)
  expect(handle.getAttribute('aria-valuenow')).toBe('334'); resize.destroy(); expect(shell.children).toHaveLength(0)
})
