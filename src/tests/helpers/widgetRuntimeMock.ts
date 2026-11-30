import type * as Runtime from '@lib/widgetSandbox/runtime';

/** What a mocked runtime noted: what each host was made with, and (`frame`) whether it draws in a frame. */
export type WidgetRuntimeState = {inits: any[], frame?: boolean, hosts?: any[]};

/**
 * `@lib/widgetSandbox/runtime` with a widget that starts in its place (`inline`) on a host that only notes what it was
 * made with: drawn on a shadow root, or (`state.frame`) in a frame. `extraHost` adds methods to each host (spies).
 * For `vi.mock('@lib/widgetSandbox/runtime', async(importOriginal) => (await import('<this>')).mockWidgetRuntime(...))`.
 */
export function mockWidgetRuntime(original: typeof Runtime, state: WidgetRuntimeState, extraHost: () => object = () => ({})) {
  return {
    ...original,
    isWidgetSandboxSupported: () => true,
    resolveWidgetTransport: () => 'inline',
    loadWidgetRuntime: () => Promise.resolve({
      prepare: () => Promise.resolve(undefined),
      createHost: (container: HTMLElement, _html: string, init: unknown) => {
        state.inits.push(init);
        const element = document.createElement(state.frame ? 'iframe' : 'div');
        container.append(element);
        const noop = (): undefined => undefined;
        const host = {
          element,
          watchesPublicData: false,
          resizeAnchor: 'top',
          setVisible: noop,
          destroy: noop,
          rebind: noop,
          setTheme: noop,
          setData: noop,
          setContentSafeArea: noop,
          setBubbleGestures: noop,
          suspend: noop,
          ...extraHost()
        };
        state.hosts?.push(host);
        return host;
      }
    })
  };
}
