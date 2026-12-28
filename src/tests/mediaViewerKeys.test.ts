// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/helpers/a11yLayer';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import pressKey from '@/tests/helpers/pressKey';

let Base: typeof import('@components/mediaViewer/base')['default'];

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  ({default: Base} = await import('@components/mediaViewer/base'));
});

function createViewer() {
  const viewer = new (Base as any)({current: undefined}, []) as any;
  const next = vi.spyOn(viewer.buttons.next, 'click');
  const prev = vi.spyOn(viewer.buttons.prev, 'click');
  viewer.setGlobalListeners();
  return {viewer, next, prev};
}

const keys = {ltr: {next: 'ArrowRight', previous: 'ArrowLeft'}};

function slider(attributes: Record<string, string> = {type: 'range'}) {
  const element = document.createElement('input');
  Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
  document.body.append(element);
  return element;
}

afterEach(() => {
  document.body.replaceChildren();
});

test('an arrow on a focused slider steps the slider, it does not page the media', () => {
  const {viewer, next, prev} = createViewer();
  const event = pressKey(slider(), keys.ltr.next);
  pressKey(slider(), keys.ltr.previous);
  pressKey(slider({role: 'slider'}), keys.ltr.next);
  expect(next).not.toHaveBeenCalled();
  expect(prev).not.toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(false);
  viewer.removeGlobalListeners();
});

test('an arrow elsewhere still pages the media', () => {
  const {viewer, next, prev} = createViewer();
  const right = pressKey(document.body, keys.ltr.next);
  pressKey(slider({type: 'text'}), keys.ltr.previous);
  expect(next).toHaveBeenCalledTimes(1);
  expect(prev).toHaveBeenCalledTimes(1);
  expect(right.defaultPrevented).toBe(true);
  viewer.removeGlobalListeners();
});

test.each([['-', false], ['=', true]])('Ctrl and %s zoom the media', (key, add) => {
  const {viewer} = createViewer();
  const zoom = vi.spyOn(viewer, 'addZoomStep').mockImplementation(() => {});
  pressKey(document.body, 'Control', {ctrlKey: true});
  const event = pressKey(document.body, key, {ctrlKey: true});
  expect(zoom).toHaveBeenCalledExactlyOnceWith(add);
  expect(event.defaultPrevented).toBe(true);
  viewer.removeGlobalListeners();
});

// ChromeOS minimizes and maximizes the window with Alt, Windows opens its Magnifier with the Windows key
test.each<[string, KeyboardEventInit, string?]>([
  ['Alt', {altKey: true}, 'Alt'],
  ['the system key', {metaKey: true}, 'Meta'],
  ['no modifier', {}]
])('- and = with %s are left to the system', (_, modifiers, modifierKey) => {
  const {viewer} = createViewer();
  const zoom = vi.spyOn(viewer, 'addZoomStep').mockImplementation(() => {});
  if(modifierKey) pressKey(document.body, modifierKey, modifiers);
  for(const key of ['-', '=']) {
    expect(pressKey(document.body, key, modifiers).defaultPrevented).toBe(false);
  }
  expect(zoom).not.toHaveBeenCalled();
  viewer.removeGlobalListeners();
});
