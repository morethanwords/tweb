// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';

vi.mock('@components/appMediaPlaybackController', () => ({
  default: {
    playbackRate: 1,
    muted: false,
    volume: 1,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }
}));

import Modes from '@config/modes';
import VideoPlayer from '@lib/mediaPlayer';
import {hlsInstancesByVideo} from '@lib/hls/hlsInstancesByVideo';
import {createQualityLevelsSwitchButton} from '@lib/mediaPlayer/qualityLevelsSwitchButton';
import contextMenuController from '@helpers/contextMenuController';
import overlayCounter from '@helpers/overlayCounter';
import withAppInFrame from '@/tests/helpers/appWindowFrame';
import {makeStream} from '@/tests/helpers/callMedia';
import pressKey from '@/tests/helpers/pressKey';
import {mountVideo} from '@/tests/helpers/videoPlayer';

test('a portrait video switches to the rendition named in the quality menu', async() => {
  const {container, video} = mountVideo();
  const hls = {
    levels: [
      {width: 480, height: 854, bitrate: 400_000},
      {width: 720, height: 1280, bitrate: 900_000},
      {width: 1080, height: 1920, bitrate: 2_500_000}
    ],
    bandwidthEstimate: 1_000_000,
    currentLevel: -1
  };
  hlsInstancesByVideo.set(video, hls as any);
  const button = createQualityLevelsSwitchButton({video, skin: 'default'});
  container.append(button.element);
  onTestFinished(() => {
    contextMenuController.close();
    button.dispose();
    container.remove();
  });
  await button.controls.loadQualityLevels();
  const toggle = await vi.waitUntil(() => container.querySelector<HTMLElement>('.btn-menu-toggle'));
  toggle.click();
  const menu = await vi.waitUntil(() => document.querySelector('.btn-menu.active'));
  const items = [...menu.querySelectorAll<HTMLElement>('.btn-menu-item-auxiliary-text')];
  expect.soft(items.map((item) => item.textContent)).toEqual(['1080p', '720p', '480p']);
  items[0].click();
  expect(hls.currentLevel).toBe(2);
});

describe('VideoPlayer keyboard shortcuts', () => {
  function mount(isCovered?: () => boolean) {
    const {container, video} = mountVideo();
    const player = new VideoPlayer({video, container, duration: 60, listenKeyboardEvents: 'always', isCovered});
    const toggleFullScreen = vi.spyOn(player as any, 'toggleFullScreen').mockImplementation(() => {});
    return {player, toggleFullScreen};
  }

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    document.body.textContent = '';
  });

  test.each([
    ['Ctrl+F', {ctrlKey: true}],
    ['Cmd+F', {metaKey: true}],
    ['Cmd+Ctrl+F', {metaKey: true, ctrlKey: true}],
    ['Alt+F', {altKey: true}]
  ])('%s is not the player\'s', (_, modifiers) => {
    const {player, toggleFullScreen} = mount();

    const event = pressKey(document.body, 'f', {code: 'KeyF', ...modifiers});

    expect(event.defaultPrevented).toBe(false);
    expect(toggleFullScreen).not.toHaveBeenCalled();
    player.cleanup();
  });

  test('F alone toggles the full screen', () => {
    const {player, toggleFullScreen} = mount();

    const event = pressKey(document.body, 'f', {code: 'KeyF'});

    expect(event.defaultPrevented).toBe(true);
    expect(toggleFullScreen).toHaveBeenCalledOnce();
    player.cleanup();
  });

  test.each([true, false])('a viewer opened over a popup keeps the keys until something covers it (covered: %s)', (covered) => {
    overlayCounter.isOverlayActive = true;
    overlayCounter.isDarkOverlayActive = true;
    onTestFinished(() => {
      overlayCounter.isDarkOverlayActive = false;
      overlayCounter.isOverlayActive = false;
    });
    const {player, toggleFullScreen} = mount(() => covered);

    pressKey(document.body, 'f', {code: 'KeyF'});

    expect(toggleFullScreen).toHaveBeenCalledTimes(covered ? 0 : 1);
    player.cleanup();
  });

  test('a player mounted in Document PiP takes shortcuts back to the tab until disposed', () => {
    let mounted!: ReturnType<typeof mount>;
    withAppInFrame((win) => {
      mounted = mount();
      pressKey(document.body, 'f', {code: 'KeyF'});
      expect(mounted.toggleFullScreen).not.toHaveBeenCalled();
      pressKey(win.document.body, 'f', {code: 'KeyF'});
      expect(mounted.toggleFullScreen).toHaveBeenCalledOnce();
    });
    pressKey(document.body, 'f', {code: 'KeyF'});
    expect(mounted.toggleFullScreen).toHaveBeenCalledTimes(2);
    mounted.player.cleanup();
    expect(pressKey(document.body, 'f', {code: 'KeyF'}).defaultPrevented).toBe(false);
  });
});

describe('VideoPlayer picture-in-picture placeholder', () => {
  let track: EventTarget & {kind: string, stop: ReturnType<typeof vi.fn>};

  beforeEach(() => {
    track = Object.assign(new EventTarget(), {kind: 'video', stop: vi.fn()});
    const stream = makeStream(track);
    Object.defineProperty(HTMLCanvasElement.prototype, 'captureStream', {configurable: true, value: () => stream});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({drawImage: vi.fn(), fillRect: vi.fn()} as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (HTMLCanvasElement.prototype as any).captureStream;
    document.body.textContent = '';
  });

  function requestBeforeLoad() {
    const {container, video} = mountVideo();
    const player = new VideoPlayer({video, container, width: 320, height: 180});

    const request = player.requestPictureInPicture();
    const standIn = Array.from(document.querySelectorAll('video')).find((element) => element !== video);
    return {player, request, standIn};
  }

  test('the picture-in-picture stand-in goes with its player', () => {
    const {player, standIn} = requestBeforeLoad();
    expect(standIn?.isConnected).toBe(true);

    player.cleanup();

    expect(standIn!.isConnected).toBe(false);
    expect(track.stop).toHaveBeenCalled();
  });

  test('a stand-in that loads after its player went is not shown', async() => {
    const {player, request, standIn} = requestBeforeLoad();
    const showStandIn = standIn!.requestPictureInPicture = vi.fn();

    player.cleanup();
    standIn!.dispatchEvent(new Event('canplay'));

    await expect(request).resolves.toBeUndefined();
    expect(showStandIn).not.toHaveBeenCalled();
  });
});

describe('VideoPlayer Space key with a11y layer', () => {
  const players: any[] = [];
  let prevA11y: boolean;

  beforeEach(() => {
    prevA11y = Modes.a11y;
    Modes.a11y = true;
  });

  afterEach(() => {
    // * the keys are listened on the document: a player of an earlier test would take them first
    players.splice(0).forEach((player) => player.cleanup());
    Modes.a11y = prevA11y;
    document.body.replaceChildren();
  });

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

  test('Space on the big play button leaves playback to its native click', () => {
    const {player, togglePlay} = createPlayer();
    const event = pressSpace(player.mainToggle);
    expect(event.defaultPrevented).toBe(false);
    expect(togglePlay).not.toHaveBeenCalled();
    player.mainToggle.click();
    expect(togglePlay).toHaveBeenCalledOnce();
  });

  test('Space on a focused link in the caption still toggles the playback: a link opens with Enter', () => {
    const {parent, togglePlay} = createPlayer();
    const link = document.createElement('a');
    link.href = 'https://example.com/';
    parent.append(link);
    pressSpace(link);
    expect(togglePlay).toHaveBeenCalledTimes(1);
  });
});
