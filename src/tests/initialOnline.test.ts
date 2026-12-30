// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';
import '@helpers/peerIdPolyfill';
import {AppImManager} from '@lib/appImManager';
import idleController from '@helpers/idleController';
import noop from '@helpers/noop';
import internalLinks from '@lib/internalLinkProcessor';
import notifications from '@lib/uiNotificationsManager';
import playback from '@components/appMediaPlaybackController';
import background from '@components/chat/bubbles/chatBackground';

vi.mock('@lib/singleInstance', () => ({default: {activateInstance() {}}}));
vi.mock('@lib/telegramMeWebManager', () => ({default: {setAuthorized() {}}}));
vi.mock('@lib/chatBackgroundStore', () => ({default: {deleteWallPapersNotOfAppThemes: async() => {}}}));
vi.mock('@appManagers/utils/useLockScreenShortcut', () => ({default: () => {}}));
vi.mock('@components/chat/audio', () => ({default: () => ({container: document.createElement('div')})}));
vi.mock('@helpers/audioAssetPlayer', () => ({default: class {}}));

test.each([true, false])('presence at startup with the tab already active: %s', (active) => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  Object.assign(internalLinks, {construct: noop});
  Object.assign(notifications, {constructAndStartAll: noop});
  Object.assign(playback, {construct: noop});
  Object.assign(background, {attach: noop});
  const im = new AppImManager();
  im.columnEl = document.createElement('div');
  for(const name of [
    'applyCurrentTheme', 'selectTab', 'appendEmojiAnimationContainer', 'renderChatTips', 'renderNews', 'createNewChat',
    'chatsSelectTab', 'setSettings', 'loadSavedReactionTags', 'onHashChange', 'attachKeydownListener',
    'attachCopyListener', 'handleAutologinDomains', 'handlePeerColors', 'checkForShare', 'init'
  ]) Object.assign(im, {[name]: noop});

  const updateMyOnlineStatus = vi.fn();
  window.dispatchEvent(active ? new KeyboardEvent('keydown', {key: '1'}) : new Event('blur'));
  expect(idleController.isIdle).toBe(!active);
  im.construct({appUsersManager: {updateMyOnlineStatus}, rootScope: {getPremium: async() => false}} as any);
  expect(updateMyOnlineStatus.mock.calls).toEqual(active ? [[false]] : []);
  vi.advanceTimersByTime(100000);
  expect(updateMyOnlineStatus).toHaveBeenCalledTimes(active ? 3 : 0);
});
