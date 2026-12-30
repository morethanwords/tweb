// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import '@/tests/helpers/a11yLayer';
import {render} from 'solid-js/web';
import {UnknownUserBubble} from '@components/chat/bubbles/unknownUser';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import pressKey from '@/tests/helpers/pressKey';
import type {PeerSettings} from '@layer';

vi.mock('@lib/langPack', () => ({default: {format: (key: string) => key}}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: () => null}));
vi.mock('@lib/richTextProcessor/wrapRichText', () => ({}));
vi.mock('@stores/serverTime', () => ({}));
vi.mock('@components/peerTitleTsx', () => ({PeerTitleTsx: () => 'Alex'}));
vi.mock('@components/stackedAvatars', () => ({StackedAvatarsTsx: () => null}));
vi.mock('@components/wrappers/customEmojiSimple', () => ({}));
vi.mock('@lib/rootScope', () => ({default: {
  managers: {appUsersManager: {getCommonChats: async() => ({chats: [{id: 42}]})}}
}}));

const userId = 21;

function renderCard(profileId = userId) {
  const toggleSidebar = vi.fn();
  const setSearchTab = vi.fn().mockResolvedValue(undefined);
  const sharedMediaTab = {peerId: profileId.toPeerId(false), setSearchTab};
  registerHotReloadGuard({appSidebarRight: {toggleSidebar, sharedMediaTab}} as any);

  const host = document.createElement('div');
  document.body.append(host);
  onTestFinished(() => host.remove());
  const settings: PeerSettings = {_: 'peerSettings', pFlags: {}, registration_month: '01.2024'};
  onTestFinished(render(() => UnknownUserBubble({
    peerId: userId.toPeerId(false),
    peerSettings: settings,
    user: {_: 'user', id: userId, pFlags: {}},
    userFull: {
      _: 'userFull', id: userId, pFlags: {}, settings, common_chats_count: 1,
      notify_settings: {_: 'peerNotifySettings'}
    }
  }), host));

  const button = host.querySelector<HTMLElement>('[role="button"][aria-label="UnknownUserSharedGroups"]')!;
  return {button, toggleSidebar, setSearchTab};
}

test.each(['click', 'Enter', ' '])('the shared group count opens the groups tab on %j', (action) => {
  const {button, toggleSidebar, setSearchTab} = renderCard();
  if(action === 'click') button.click();
  else pressKey(button, action);

  expect(toggleSidebar).toHaveBeenCalledWith(true);
  expect(setSearchTab).toHaveBeenCalledExactlyOnceWith('groups');
});

test('the card does not open a different profile', () => {
  const {button, toggleSidebar, setSearchTab} = renderCard(22);
  button.click();
  expect(toggleSidebar).not.toHaveBeenCalled();
  expect(setSearchTab).not.toHaveBeenCalled();
});
