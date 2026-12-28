// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {ChatType} from '@components/chat/chatType';
import pause from '@helpers/schedulers/pause';
import rootScope from '@lib/rootScope';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';

const mocks = vi.hoisted(() => ({toastError: vi.fn()}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/chat/topbarPlates', () => ({createTopbarPlates: vi.fn()}));
vi.mock('@components/chat/pinnedMessage', () => ({default: vi.fn()}));
vi.mock('@components/sidebarRight/tabs/statistics', () => ({default: class {}}));
vi.mock('@components/rtmp/adminPopup', () => ({showRtmpStartStreamPopup: vi.fn()}));
vi.mock('@components/popups/sendGift', () => ({default: vi.fn()}));
vi.mock('@lib/calls/groupCallsController', () => ({default: {addEventListener: vi.fn()}}));

let ChatTopbar: typeof import('@components/chat/topbar').default;
beforeAll(async() => {
  stubComponentGlobals();
  ({default: ChatTopbar} = await import('@components/chat/topbar'));
}, 120e3);

const PEER_ID = (100 as ChatId).toPeerId(true);

function openChat() {
  const onlines = deferred<number>();
  const getOnlines = vi.fn(() => onlines.promise);
  const setPeerStatus = vi.fn(async(): Promise<undefined> => undefined);
  const topbar: any = Object.assign(Object.create(ChatTopbar.prototype), {
    subtitle: document.createElement('div'),
    chat: {type: ChatType.Chat, peerId: PEER_ID, appImManager: {setPeerStatus}},
    managers: {appProfileManager: {getOnlines}}
  });
  const status = topbar.createStatus();
  onTestFinished(() => status.destroy());
  return {onlines, getOnlines, setPeerStatus, status};
}

describe('the number of members in the header', () => {
  test('is drawn anew when the full chat changes, once those online are known', async() => {
    const {onlines, setPeerStatus} = openChat();

    rootScope.dispatchEventSingle('peer_full_update', PEER_ID);
    await pause(0);
    expect(setPeerStatus).not.toHaveBeenCalled();

    onlines.resolve(3);
    await pause(0);
    expect(setPeerStatus).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({peerId: PEER_ID, needClear: false}));
  });

  test('is drawn anew without those online when the server refuses their number', async() => {
    const {onlines, setPeerStatus} = openChat();
    rootScope.dispatchEventSingle('peer_full_update', PEER_ID);
    onlines.promise.catch(() => {});
    onlines.reject(new Error('CHAT_ADMIN_REQUIRED'));
    await pause(0);
    expect(setPeerStatus).toHaveBeenCalledOnce();
  });

  test('is left alone by another chat\'s change and once the chat is closed', async() => {
    const {onlines, getOnlines, setPeerStatus, status} = openChat();
    rootScope.dispatchEventSingle('peer_full_update', (101 as ChatId).toPeerId(true));
    expect(getOnlines).not.toHaveBeenCalled();

    rootScope.dispatchEventSingle('peer_full_update', PEER_ID);
    status.destroy();
    onlines.resolve(3);
    await pause(0);
    expect(setPeerStatus).not.toHaveBeenCalled();
  });
});
