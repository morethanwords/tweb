/**
 * Runs `callback` once the page is idle - at most `timeout` ms away when given - or after `fallback` ms (100 by
 * default; `false` runs it at once) where there are no idle callbacks (Safari). `win` is the window to wait on
 * (the page's own by default). Returns what cancels it.
 */
export default function whenIdle(callback: () => void, {timeout, fallback = 100, win = globalThis as any}: {timeout?: number, fallback?: number | false, win?: Window} = {}) {
  if(win.requestIdleCallback) {
    const id = win.requestIdleCallback(callback, timeout ? {timeout} : undefined);
    return () => win.cancelIdleCallback?.(id);
  }

  if(fallback === false) {
    callback();
    return () => {};
  }

  const id = setTimeout(callback, fallback);
  return () => clearTimeout(id);
}
