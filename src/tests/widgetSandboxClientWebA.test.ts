import pause from '@helpers/schedulers/pause';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {mountWidgetBlock} from '@/tests/helpers/widgetBlockMount';

const runtime = vi.hoisted(() => ({
  inits: [] as {isProtected?: boolean, reducedMotion?: boolean}[],
  hosts: [] as {setProtected: ReturnType<typeof vi.fn>, setReducedMotion: ReturnType<typeof vi.fn>}[]
}));
vi.mock('@lib/apiManagerProxy', () => ({default: new Proxy({}, {get: () => (): undefined => undefined})}));
vi.mock('@lib/widgetSandbox/theme', () => ({getWidgetTheme: () => ({}), watchChatTheme: (): undefined => undefined}));
vi.mock('@helpers/themeController', () => ({default: {isNight: () => false}}));
vi.mock('@lib/widgetSandbox/runtime', async(importOriginal) => (await import('@/tests/helpers/widgetRuntimeMock')).mockWidgetRuntime(await importOriginal(), runtime, () => ({setProtected: vi.fn(), setReducedMotion: vi.fn()})));

// * the animation level as a signal: the real one is kept in the app settings, which live behind the managers
const motion = vi.hoisted(() => ({signal: undefined as undefined | [() => boolean, (value: boolean) => void]}));
vi.mock('@helpers/liteMode', async() => {
  const {createSignal} = await import('solid-js');
  motion.signal = createSignal(true);
  return {default: {isAvailable: () => motion.signal[0](), getAnimationLevel: () => 2}};
});

const message = (pFlags: Record<string, true> = {}, extra: object = {}) => ({_: 'message', pFlags, ...extra}) as any;

describe('isContentProtected agrees with the context menu\'s copy rule', () => {
  let isContentProtected: typeof import('@lib/widgetSandbox/protection').default;
  beforeAll(async() => {
    isContentProtected = (await import('@lib/widgetSandbox/protection')).default;
  });

  it('protects what cannot be forwarded: a noforwards message or peer', () => {
    expect(isContentProtected(message({noforwards: true}), {canForward: false, chatNoForwards: false})).toBe(true);
    expect(isContentProtected(message(), {canForward: false, chatNoForwards: true})).toBe(true);
    expect(isContentProtected(message(), {canForward: true, chatNoForwards: false})).toBe(false);
  });

  it('never protects a welcome template', () => {
    expect(isContentProtected(message({welcome_template: true}), {canForward: false, chatNoForwards: true})).toBe(false);
  });

  it('protects an anchored message by its own flag or its chat\'s, not by its being unforwardable', () => {
    const anchored = (flags: Record<string, true> = {}) => message({ephemeral_anchored: true, ...flags}, {ephemeral_id: 1});
    expect(isContentProtected(anchored(), {canForward: false, chatNoForwards: false})).toBe(false);
    expect(isContentProtected(anchored({noforwards: true}), {canForward: false, chatNoForwards: false})).toBe(true);
    expect(isContentProtected(anchored(), {canForward: false, chatNoForwards: true})).toBe(true);
  });
});

describe('a widget block', () => {
  let WidgetBlock: typeof import('@components/widgetSandbox/widgetBlock').default;
  let render: typeof import('solid-js/web').render;
  let createSignal: typeof import('solid-js').createSignal;

  beforeAll(async() => {
    stubBrowserGlobals();
    WidgetBlock = (await import('@components/widgetSandbox/widgetBlock')).default;
    render = (await import('solid-js/web')).render;
    createSignal = (await import('solid-js')).createSignal;
  }, 60_000);

  afterEach(() => {
    runtime.inits.length = 0;
    runtime.hosts.length = 0;
    document.body.replaceChildren();
  });

  const mount = async(props: Partial<Parameters<typeof WidgetBlock>[0]>) => {
    // the properties stay reactive: a getter in `props` is read by the block as the signal it stands for
    const {dispose} = await mountWidgetBlock(render, () => WidgetBlock(Object.defineProperties({html: '<div></div>', widgetKey: 'e2e:webA'}, Object.getOwnPropertyDescriptors(props)) as any), runtime.inits);
    // the host is the block's once it is shown
    await pause(0);
    return dispose;
  };

  it('gives the host the protection and the motion level it is made at', async() => {
    motion.signal[1](true);
    const dispose = await mount({isProtected: true});
    expect(runtime.inits[0].isProtected).toBe(true);
    expect(runtime.inits[0].reducedMotion).toBe(false);
    dispose();
  });

  it('calls setProtected when the protection changes, and not for the same value again', async() => {
    const [isProtected, setIsProtected] = createSignal(false);
    const dispose = await mount({get isProtected() { return isProtected(); }});
    expect(runtime.inits[0].isProtected).toBe(false);
    const host = runtime.hosts[0];
    setIsProtected(true);
    expect(host.setProtected).toHaveBeenCalledTimes(1);
    expect(host.setProtected).toHaveBeenCalledWith(true);
    dispose();
  });

  it('calls setReducedMotion as the animation level leaves and returns to full', async() => {
    motion.signal[1](true);
    const dispose = await mount({});
    const host = runtime.hosts[0];
    motion.signal[1](false);
    expect(host.setReducedMotion).toHaveBeenLastCalledWith(true);
    motion.signal[1](true);
    expect(host.setReducedMotion).toHaveBeenLastCalledWith(false);
    expect(host.setReducedMotion).toHaveBeenCalledTimes(2);
    dispose();
  });
});
