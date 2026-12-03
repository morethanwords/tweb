/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/**
 * A window of timers of its own (Document PiP) for `setAppWindow`: what is set on it waits in `timers`, with its delay
 * in `delays`, till the test runs it; the tab's own timers never run it
 */
export default function createTimerWindow(document: Pick<Document, 'visibilityState'>) {
  const timers: (() => void)[] = [], delays: number[] = [];
  const win = {
    document,
    setTimeout: (callback: () => void, delay: number) => (delays.push(delay), timers.push(callback)),
    clearTimeout: () => {}
  } as any as Window;

  return {win, timers, delays};
}
