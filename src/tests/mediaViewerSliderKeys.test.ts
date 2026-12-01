import '@/tests/helpers/a11yLayer';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import pressKey from '@/tests/helpers/pressKey';

vi.mock('@environment/webpSupport', () => ({default: true}));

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
