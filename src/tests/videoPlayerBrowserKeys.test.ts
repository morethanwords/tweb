/*
 * The video player's F (full screen) is its own only pressed alone: held with Ctrl, Cmd or Alt it is the app's search
 * (Ctrl/Cmd/Alt+F) or the system's (the window's full screen on a Mac, Cmd+Ctrl+F) - and with a video open in the
 * media viewer the player took it too, so the video went full screen on top of what the key was for.
 */
import '@/tests/mocks/chatInputIntegrationUi';
import {afterEach, expect, test, vi} from 'vitest';

vi.mock('@components/appMediaPlaybackController', () => import('@/tests/mocks/appMediaPlaybackController'));

import VideoPlayer from '@lib/mediaPlayer';
import pressKey from '@/tests/helpers/pressKey';
import {mountVideo} from '@/tests/helpers/videoPlayer';

function mount() {
  const {container, video} = mountVideo();
  const player = new VideoPlayer({video, container, duration: 60, listenKeyboardEvents: 'always'});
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
