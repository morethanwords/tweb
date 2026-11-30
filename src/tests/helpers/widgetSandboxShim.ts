/** What the glue answers the shim's modules, run here outside QuickJS (sandbox/host.ts's `__host`): set `onHost`. */
export const shimHost: {onHost: (kind: string, arg?: string) => unknown} = {onHost: () => undefined};

/** The shim's modules, with the glue's globals they read as they load, and no-op hooks of the sandbox's for its mirror. */
export async function loadShim() {
  const globals = globalThis as any;
  globals.__host ??= (kind: string, arg?: string) => shimHost.onHost(kind, arg);
  globals.__hostBinary ??= (): null => null;
  const [canvas, {document}, {setHooks, ensureCreated}, {getComputedStyle}, globalsModule, policy, host] = await Promise.all([
    import('widget-sandbox/sandbox/canvas'),
    import('widget-sandbox/sandbox/dom'),
    import('widget-sandbox/sandbox/capture'),
    import('widget-sandbox/sandbox/layout'),
    import('widget-sandbox/sandbox/globals'),
    import('widget-sandbox/shared/canvas-policy'),
    import('widget-sandbox/sandbox/host')
  ]);
  setHooks({elementCreated() {}, attributeChanged() {}, elementSynced() {}, flushExtra() {}});
  return {
    ...canvas, document, ensureCreated, getComputedStyle,
    matchMedia: globalsModule.matchMedia, mediaChanged: globalsModule.mediaChanged, nextTask: host.invalidateLayout, policy
  };
}
