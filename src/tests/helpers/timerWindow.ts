/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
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
