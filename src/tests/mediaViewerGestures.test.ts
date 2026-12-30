// @vitest-environment ./src/tests/domEnv.ts
import {getSimulatedEvent} from '@helpers/dom/dispatchEvent';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

vi.mock('@environment/touchSupport', () => ({default: true}));

let Base: typeof import('@components/mediaViewer/base')['default'];
let liteMode: typeof import('@helpers/liteMode')['default'];
let viewer: any;
let target: HTMLElement;

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  Object.assign(window, {innerWidth: 400, innerHeight: 800});
  ({default: Base} = await import('@components/mediaViewer/base'));
  ({default: liteMode} = await import('@helpers/liteMode'));
});

function touch(type: string, ...xs: number[]) {
  const touches = xs.map((x) => ({target, clientX: x, pageX: x, clientY: 400, pageY: 400}));
  target.dispatchEvent(Object.assign(getSimulatedEvent(type), {touches}));
}

beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout']});
  vi.spyOn(liteMode, 'isAvailable').mockReturnValue(true);
  viewer = new Base({go: vi.fn()} as any, []);
  viewer.setListeners();
  document.body.append(viewer.wholeDiv);
  viewer.content.media.getBoundingClientRect = () => new DOMRect(0, 0, 400, 800);
  target = viewer.content.mover;

  touch('touchstart', 150);
  touch('touchstart', 150, 250);
  touch('touchmove', 100, 300);
  expect(viewer.transform).toEqual({x: -200, y: -400, scale: 2});
});

afterEach(() => {
  viewer.swipeHandler.removeListeners();
  viewer.wholeDiv.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test('the remaining finger pans from its own position and a new pinch keeps that pan', () => {
  touch('touchend', 300);
  touch('touchmove', 250);
  expect(viewer.transform.x).toBe(-250);

  const photoX = (200 - viewer.transform.x) / viewer.transform.scale;
  touch('touchstart', 250, 150);
  touch('touchmove', 275, 125);
  touch('touchend', 125);
  touch('touchend');
  expect(viewer.transform.scale).toBe(3);
  expect(viewer.transform.x + photoX * viewer.transform.scale).toBe(200);
});

test('replacing a finger can zoom again without an intervening drag', () => {
  touch('touchend', 100);
  touch('touchstart', 100, 200);
  touch('touchmove', 100, 250);
  expect(viewer.transform.scale).toBe(3);
});

test('after zooming out, a second pinch does not page the album', () => {
  touch('touchmove', 180, 220);
  touch('touchend', 180);
  expect(viewer.transform.scale).toBe(1);
  touch('touchstart', 180, 280);
  touch('touchmove', 90, 330);
  expect(viewer.listLoader.go).not.toHaveBeenCalled();
  expect(viewer.transform.scale).toBeCloseTo(2.4);
});

test.each(['ltr', 'rtl'])('a fresh swipe after both fingers lift still pages in %s', (dir) => {
  const root = document.documentElement;
  const previous = root.dir;
  try {
    root.dir = dir;
    touch('touchmove', 180, 220);
    touch('touchend', 180);
    touch('touchend');
    touch('touchstart', 200);
    touch('touchmove', dir === 'rtl' ? 300 : 100);
    expect(viewer.listLoader.go).toHaveBeenCalledExactlyOnceWith(1);
  } finally {
    root.dir = previous;
  }
});

test.each([250, 750])('a pan held still for %i ms has no inertia, a new flick still does', (hold) => {
  touch('touchend', 100);
  touch('touchend');
  touch('touchstart', 100);
  for(let x = 106; x <= 220; x += 6) {
    vi.advanceTimersByTime(16);
    touch('touchmove', x);
  }
  expect(viewer.transform.x).toBe(-80);
  vi.advanceTimersByTime(hold);
  touch('touchend');
  expect(viewer.transform.x).toBe(-80);

  touch('touchstart', 220);
  touch('touchmove', 210);
  vi.advanceTimersByTime(50);
  touch('touchmove', 190);
  touch('touchend');
  expect(viewer.transform.x).toBeLessThan(-110);
});

test('a small adjustment after a pause does not fling the whole previous drag', () => {
  touch('touchend', 100);
  touch('touchmove', 220);
  vi.advanceTimersByTime(600);
  touch('touchmove', 221);
  touch('touchend');
  expect(viewer.transform.x).toBe(-79);
});

test.each(['touchcancel', 'reduced motion'])('a flick stops on %s', (reason) => {
  touch('touchend', 100);
  touch('touchmove', 120);
  vi.advanceTimersByTime(16);
  touch('touchmove', 130);
  if(reason === 'reduced motion') vi.mocked(liteMode.isAvailable).mockImplementation((key) => key !== 'motion');
  touch(reason === 'touchcancel' ? 'touchcancel' : 'touchend');
  expect(viewer.transform.x).toBe(-170);
});

test.each([0, 1500])('a mouse drag stops on release after %i ms', (hold) => {
  touch('touchend', 100);
  touch('touchend');
  target.dispatchEvent(Object.assign(getSimulatedEvent('pointerdown'), {pointerType: 'mouse'}));
  const mouse = (type: string, clientY: number) =>
    target.dispatchEvent(new MouseEvent(type, {bubbles: true, clientX: 200, clientY}));

  mouse('mousedown', 300);
  mouse('mousemove', 400);
  vi.advanceTimersByTime(750);
  mouse('mousemove', 410);
  expect(viewer.transform.y).toBe(-290);
  vi.advanceTimersByTime(hold);
  mouse('mouseup', 410);
  expect(viewer.transform.y).toBe(-290);
});
