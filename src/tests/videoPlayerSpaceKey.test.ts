import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import '@/tests/helpers/a11yLayer';
import pressKey from '@/tests/helpers/pressKey';

vi.mock('@environment/webpSupport', () => ({default: true}));
vi.mock('@environment/touchSupport', () => ({default: false}));

let VideoPlayer: typeof import('@lib/mediaPlayer')['default'];

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  ({default: VideoPlayer} = await import('@lib/mediaPlayer'));
});

const players: any[] = [];

function createPlayer() {
  const video = document.createElement('video');
  // * the app's playback rate is not loaded here
  Object.defineProperty(video, 'playbackRate', {configurable: true, writable: true, value: 1});
  const parent = document.createElement('div');
  parent.append(video);
  document.body.append(parent);
  const player = new VideoPlayer({video, duration: 60, listenKeyboardEvents: 'always'}) as any;
  players.push(player);
  const togglePlay = vi.spyOn(player, 'togglePlay').mockImplementation(() => {});
  return {player, parent, togglePlay};
}

const pressSpace = (target: HTMLElement) => pressKey(target, ' ', {code: 'Space'});

afterEach(() => {
  // * the keys are listened on the document: a player of an earlier test would take them first
  players.splice(0).forEach((player) => player.cleanup());
  document.body.replaceChildren();
});

test('Space on a focused button is the button\'s: the player does not toggle and the click is not cancelled', () => {
  const {parent, togglePlay} = createPlayer();
  const close = document.createElement('button');
  parent.append(close);
  const event = pressSpace(close);
  expect(togglePlay).not.toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(false);
});

test('Space elsewhere still toggles the playback', () => {
  const {togglePlay} = createPlayer();
  const event = pressSpace(document.body);
  expect(togglePlay).toHaveBeenCalledTimes(1);
  expect(event.defaultPrevented).toBe(true);
});

test('Space on the big play button, which has no click of its own, still toggles the playback', () => {
  const {player, togglePlay} = createPlayer();
  const event = pressSpace(player.mainToggle);
  expect(togglePlay).toHaveBeenCalledTimes(1);
  expect(event.defaultPrevented).toBe(true);
});

test('Space on a focused link in the caption still toggles the playback: a link opens with Enter', () => {
  const {parent, togglePlay} = createPlayer();
  const link = document.createElement('a');
  link.href = 'https://example.com/';
  parent.append(link);
  pressSpace(link);
  expect(togglePlay).toHaveBeenCalledTimes(1);
});
