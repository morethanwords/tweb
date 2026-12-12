import {afterEach, expect, test, vi} from 'vitest';
import {setAppWindow} from '@helpers/appWindow';
import GlowCanvases from '@components/chat/glowCanvases';

vi.mock('@components/resizeObserver', () => ({observeResize: () => () => {}}));
vi.mock('@helpers/dom/createAppWindowIntersectionObserver', () => ({
  default: () => ({observe: () => {}, disconnect: () => {}})
}));
vi.mock('@components/wallet/visual/gl', () => ({
  getWebGL2Context: () => new Proxy({}, {get: (_, key) => key === 'getParameter' ? () => 'gpu' : key === 'getExtension' ? (): null => null : () => {}}),
  createProgram: () => ({}),
  uniformLocations: () => ({}),
  loseContext: () => {}
}));

afterEach(() => {
  setAppWindow(window);
  document.body.replaceChildren();
});

test('drawn every frame, the frames are the app window\'s: a Document PiP\'s while the app is there', () => {
  const iframe = document.createElement('iframe');
  document.body.append(iframe);
  const pip = iframe.contentWindow;
  const inPip = vi.fn<(callback: FrameRequestCallback) => number>(() => 1);
  pip.requestAnimationFrame = inPip;
  pip.cancelAnimationFrame = vi.fn();
  const inTab = vi.spyOn(window, 'requestAnimationFrame');

  setAppWindow(pip);
  const field = pip.document.createElement('div');
  pip.document.body.append(field);
  const onFrame = vi.fn();
  const glow = new GlowCanvases(field, {fragment: '', margin: 8, onLayout: () => {}, onFrame, continuous: true});
  try {
    expect(onFrame).toHaveBeenCalledTimes(1);
    expect(inPip).toHaveBeenCalledTimes(1);
    inPip.mock.calls[0][0](0);
    expect(onFrame).toHaveBeenCalledTimes(2);
    expect(inPip).toHaveBeenCalledTimes(2);
    expect(inTab).not.toHaveBeenCalled();
  } finally {
    glow.destroy();
    inTab.mockRestore();
  }
});

test('its canvases are at the device pixels of the window the field is in, a Document PiP\'s on a display of its own', () => {
  const iframe = document.createElement('iframe');
  document.body.append(iframe);
  const pip = iframe.contentWindow;
  Object.defineProperty(pip, 'devicePixelRatio', {value: 3, configurable: true});
  Object.defineProperty(window, 'devicePixelRatio', {value: 1, configurable: true});
  const field = pip.document.createElement('div');
  pip.document.body.append(field);
  const scales: number[] = [];
  const glow = new GlowCanvases(field, {fragment: '', margin: 8, onLayout: ({scale}) => scales.push(scale), onFrame: () => {}, continuous: false});
  try {
    expect(scales).toEqual([3, 3]);
  } finally {
    glow.destroy();
  }
});
