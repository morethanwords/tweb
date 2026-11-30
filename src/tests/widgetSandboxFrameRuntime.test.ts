import {afterEach, describe, expect, it, vi} from 'vitest';
import pause from '@helpers/schedulers/pause';
import {stubIdleResizeObserver} from '@/tests/helpers/widgetSandboxRenderer';

// The `frame` transport's page (renderer/frame-runtime.ts), driven through the port it hands the embedding window. The
// host makes `init` wait for the engine's files, and sends what changed meanwhile (the theme, the client's reduced
// motion) before it: none of it may be lost with the validator that does not exist yet.

const frame = vi.hoisted(() => ({made: [] as {colorScheme?: string, reducedMotion?: boolean}[]}));
vi.mock('widget-sandbox/host/validator', async(importOriginal) => {
  const actual = await importOriginal<typeof import('widget-sandbox/host/validator')>();
  return {
    ...actual,
    Validator: class extends actual.Validator {
      constructor(diag: (kind: string, detail: string) => void, env?: {colorScheme?: string, reducedMotion?: boolean}) {
        super(diag);
        frame.made.push(env);
        // (the vendor.d.ts constructor takes the diag alone)
        (this as unknown as {env: object}).env = env;
      }
    }
  };
});
vi.mock('widget-sandbox/host/glue', () => ({createGlue: () => ({receive() {}, kill() {}, destroy() {}})}));

/** The host's end of the port the frame made, once the frame has announced itself. */
async function openFrame() {
  stubIdleResizeObserver();
  vi.stubGlobal('matchMedia', () => ({matches: false, addEventListener() {}, removeEventListener() {}}));
  const posted = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  await import('widget-sandbox/renderer/frame-runtime');
  const ready = posted.mock.calls.find((call) => (call[0] as {type?: string})?.type === 'tw-renderer-ready') as unknown as [unknown, string, MessagePort[]];
  const port = ready[2][0];
  return {
    port,
    send: (msg: object) => port.postMessage({type: 'tw-engine', msg}),
    sendToRenderer: (msg: object) => port.postMessage(msg)
  };
}
const CONFIG = {theme: 'light', reducedMotion: false, policy: 'compat'};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
  frame.made.length = 0;
});

describe('the engine frame before its init', () => {
  it('makes the validator from the theme and reduced motion the host sent while the engine\'s files loaded', async() => {
    const {port, send} = await openFrame();
    send({type: 'reducedMotion', reduced: true});
    send({type: 'theme', theme: 'dark'});
    send({type: 'init', html: '', transport: 'frame', config: CONFIG});
    await pause(20);
    expect(frame.made).toEqual([{colorScheme: 'dark', reducedMotion: true, scope: 'document'}]);
    port.close();
  });

  it('makes it from the config alone when the host sent nothing before', async() => {
    const {port, send} = await openFrame();
    send({type: 'init', html: '', transport: 'frame', config: {...CONFIG, theme: 'dark', reducedMotion: true}});
    await pause(20);
    expect(frame.made).toEqual([{colorScheme: 'dark', reducedMotion: true, scope: 'document'}]);
    port.close();
  });

  it('keeps the latest of several updates', async() => {
    const {port, send} = await openFrame();
    send({type: 'reducedMotion', reduced: true});
    send({type: 'reducedMotion', reduced: false});
    send({type: 'init', html: '', transport: 'frame', config: {...CONFIG, reducedMotion: true}});
    await pause(20);
    expect(frame.made).toEqual([{colorScheme: 'light', reducedMotion: false, scope: 'document'}]);
    port.close();
  });
});
