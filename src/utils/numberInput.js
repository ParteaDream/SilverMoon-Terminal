/**
 * 数字输入框体验：值为 0 时聚焦清空显示，让用户直接键入；
 * 空值失焦时恢复 0 并同步 React 状态。
 *
 * 不能依赖 input.select()：Chromium 的 number input 不支持 selection，
 * 直接 select 后键入会变成 05。这里只改 DOM 显示，不主动触发 onChange；
 * 用户真正键入时才走组件自己的 onChange。
 */
export function clearZeroOnNumberFocus(event) {
  const el = event.currentTarget
  if (!(el instanceof HTMLInputElement) || el.type !== 'number' || el.disabled || el.readOnly) return
  if (el.value === '' || Number(el.value) !== 0) return
  el.dataset.numberZeroCleared = '1'
  el.value = ''
}

export function restoreZeroOnNumberBlur(event) {
  const el = event.currentTarget
  if (!(el instanceof HTMLInputElement) || el.dataset?.numberZeroCleared !== '1') return
  delete el.dataset.numberZeroCleared
  if (el.value.trim() !== '') return
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
  if (!setter) return
  setter.call(el, '0')
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
