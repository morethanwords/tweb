import '@helpers/peerIdPolyfill';
import {describe, expect, it, vi} from 'vitest';
import {AppNotificationsManager} from '@appManagers/appNotificationsManager';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import type {PeerNotifySettings} from '@layer';
import deferred from '@/tests/helpers/deferred';

const CHANNEL = (300 as ChatId).toPeerId(true);
const GROUP = (301 as ChatId).toPeerId(true);
const FOREVER = 0x7FFFFFFF;

const COMMUNITY_ID = 400 as ChatId;

const makeNotifications = (
  own: Partial<PeerNotifySettings>,
  broadcasts: Partial<PeerNotifySettings> = {},
  community?: Partial<PeerNotifySettings>
) => {
  const manager = new AppNotificationsManager();
  const updateNotifySettings = vi.fn(async() => {});
  const processLocalUpdate = ({peer, notify_settings}: any) => manager.savePeerSettings({
    peerId: peer.peer.peerId,
    settings: notify_settings,
    changed: true
  });
  Object.assign(manager as any, {
    appPeersManager: {
      isBroadcast: (peerId: PeerId) => peerId === CHANNEL,
      isForum: () => false,
      isBotforum: () => false,
      getInputPeerById: (peerId: PeerId) => ({_: 'inputPeerMock', peerId}),
      getPeerId: (peer: any) => peer.peerId,
      getInputNotifyPeerById: () => ({_: 'inputNotifyBroadcasts'})
    },
    appChatsManager: {getChat: () => ({_: 'channel', linked_community_id: community && COMMUNITY_ID})},
    apiUpdatesManager: {processLocalUpdate},
    checkMuteUntilThrottled: () => {},
    timeManager: {getServerTime: () => Math.floor(Date.now() / 1000)},
    rootScope: {dispatchEvent: () => {}},
    updateNotifySettings
  });
  Object.assign((manager as any).peerSettings, {
    notifyPeer: {
      [CHANNEL]: {_: 'peerNotifySettings', ...own},
      [GROUP]: {_: 'peerNotifySettings', ...own}
    },
    notifyBroadcasts: {_: 'peerNotifySettings', mute_until: 0, ...broadcasts},
    notifyCommunity: community ? {[COMMUNITY_ID]: {_: 'peerNotifySettings', ...community}} : {}
  });
  return {manager, updateNotifySettings};
};

describe('silent posts of a channel', () => {
  it('are the channel\'s own setting, and mute nothing', () => {
    const {manager} = makeNotifications({silent: true});
    expect(manager.isSilentPosting(CHANNEL)).toBe(true);
    expect(manager.isPeerLocalMuted({peerId: CHANNEL})).toBe(false);
  });

  it('are not taken from what all channels have, nor from a group\'s setting', () => {
    expect(makeNotifications({}, {silent: true}).manager.isSilentPosting(CHANNEL)).toBe(false);
    expect(makeNotifications({silent: true}).manager.isSilentPosting(GROUP)).toBe(false);
  });

  it('are taken from the Community of the channel until it has its own', () => {
    expect(makeNotifications({}, {}, {silent: true}).manager.isSilentPosting(CHANNEL)).toBe(true);
    expect(makeNotifications({silent: false}, {}, {silent: true}).manager.isSilentPosting(CHANNEL)).toBe(false);
  });

  it('are on before the server answers, and off again when it refuses', async() => {
    const {manager, updateNotifySettings} = makeNotifications({mute_until: FOREVER});
    const answer = deferred<void>();
    updateNotifySettings.mockReturnValue(answer.promise);
    const changed = manager.setSilentPosting(CHANNEL, true);
    await vi.waitFor(() => expect(updateNotifySettings).toHaveBeenCalled());
    expect(manager.isSilentPosting(CHANNEL)).toBe(true);

    answer.reject({type: 'FLOOD_WAIT_5'});
    await expect(changed).rejects.toMatchObject({type: 'FLOOD_WAIT_5'});
    expect(manager.isSilentPosting(CHANNEL)).toBe(false);
    expect(manager.isPeerLocalMuted({peerId: CHANNEL})).toBe(true);
  });

  it('keep the channel muted when it was', async() => {
    const {manager, updateNotifySettings} = makeNotifications({mute_until: FOREVER});
    await manager.setSilentPosting(CHANNEL, true);
    expect(updateNotifySettings).toHaveBeenCalledWith(
      expect.objectContaining({_: 'inputNotifyPeer'}),
      expect.objectContaining({silent: true, mute_until: FOREVER})
    );
  });

  it.each([
    ['a post to such a channel', CHANNEL, true, undefined, true],
    ['a post to a channel that notifies', CHANNEL, false, undefined, undefined],
    ['a post sent without sound by hand', CHANNEL, false, true, true],
    ['a message to a group', GROUP, true, undefined, undefined]
  ])('%s', (_name, peerId, setting, asked, sent) => {
    const {manager: notifications} = makeNotifications({silent: setting});
    const messages = new AppMessagesManager();
    Object.assign(messages as any, {
      appNotificationsManager: notifications,
      appPeersManager: {isBotforum: () => false, isSavedDialog: () => false},
      getInputReplyTo: (): undefined => undefined,
      getCommonThingsForSending: () => Promise.resolve({})
    });
    const options: {peerId: PeerId, silent?: boolean} = {peerId, silent: asked};
    messages.checkSendOptions(options);
    expect(options.silent).toBe(sent);
  });
});
