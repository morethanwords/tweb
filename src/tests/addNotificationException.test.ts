// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import '@/tests/mocks/workersAndSidebars';
import {closePopups, settlePopups} from '@/tests/mocks/popupTimers';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import {render} from 'solid-js/web';
import rootScope from '@lib/rootScope';
import NotificationExceptions from '@components/sidebarLeft/tabs/notificationExceptions';
import {AppNotificationsManager} from '@appManagers/appNotificationsManager';
import {MUTE_UNTIL} from '@appManagers/constants';

const pick = vi.hoisted(() => vi.fn());
vi.mock('@components/popups/pickUser', () => ({default: pick}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [{
  payload: {inputKey: 'inputNotifyChats', exceptions: () => []},
  managers: rootScope.managers
}]}));
vi.mock('@components/avatarNew', () => ({AvatarNewTsx: () => null}));
vi.mock('@components/peerTitleTsx', () => ({PeerTitleTsx: () => null}));
vi.mock('@components/communities/communityAvatarElement', () => ({default: vi.fn()}));
vi.mock('@components/popups/datePicker', () => ({default: vi.fn()}));

beforeAll(installLocalStrings);

test.each([
  {muted: true, action: 'Unmute', muteUntil: 0},
  {muted: false, action: 'Mute', muteUntil: MUTE_UNTIL}
])('adding an exception when groups are muted=$muted offers $action', async({muted, action, muteUntil}) => {
  vi.useFakeTimers();
  const peerId = (993 as ChatId).toPeerId(true);
  const mutePeer = vi.fn();
  const notifications = new AppNotificationsManager();
  Object.assign(notifications, {
    timeManager: {getServerTime: () => Date.now() / 1000},
    appChatsManager: {getChat: () => ({_: 'chat'})},
    appPeersManager: {
      getInputNotifyPeerById: ({ignorePeerId}: {ignorePeerId?: boolean}) =>
        ignorePeerId ? {_: 'inputNotifyChats'} : {_: 'inputNotifyPeer', peer: {_: 'inputPeerChat', chat_id: 993}},
      getPeerId: () => peerId
    },
    areTypesChecked: true
  });
  Object.assign((notifications as any).peerSettings, {
    notifyChats: {_: 'peerNotifySettings', mute_until: muted ? MUTE_UNTIL : 0},
    notifyUsers: {_: 'peerNotifySettings'},
    notifyBroadcasts: {_: 'peerNotifySettings'},
    notifyPeer: {[peerId]: {_: 'peerNotifySettings'}}
  });
  const previous = rootScope.managers;
  rootScope.managers = {
    appMessagesManager: {mutePeer},
    appNotificationsManager: notifications
  } as any;
  const dispose = render(NotificationExceptions, document.body);
  try {
    document.querySelector('button')!.click();
    await pick.mock.lastCall![0].onSelect([{peerId}]);
    await settlePopups();

    const popup = document.querySelector('.popup-mute.active')!;
    const button = popup.querySelector<HTMLButtonElement>('.popup-button')!;
    expect(button.textContent).toBe(action);
    const selected = popup.querySelector<HTMLInputElement>('input:checked')!;
    expect(selected.closest('.row')?.textContent).toBe(muted ? 'Unmute' : 'Forever');
    if(muted) {
      popup.querySelector<HTMLInputElement>('input[type="radio"]')!.click();
      expect(button.textContent).toBe('Mute');
      selected.click();
      expect(button.textContent).toBe('Unmute');
    }

    expect(mutePeer).not.toHaveBeenCalled();
    button.click();
    expect(mutePeer).toHaveBeenCalledExactlyOnceWith({peerId, muteUntil, threadId: undefined});
  } finally {
    dispose();
    await closePopups();
    rootScope.managers = previous;
  }
});
