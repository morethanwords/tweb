import {expect, it, vi} from 'vitest';
import type {InputPeer, UrlAuthResult} from '@layer';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import AppSeamlessLoginManager from '@appManagers/appSeamlessLoginManager';
import {EPHEMERAL_MESSAGE_ID_OFFSET} from '@appManagers/constants';
import isEphemeralMessageId from '@appManagers/utils/messageId/isEphemeralMessageId';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';

const url = 'https://shop.example/login?next=%2Fcart';
const channel: InputPeer.inputPeerChannel = {_: 'inputPeerChannel', channel_id: 732, access_hash: '891'};
const {peerId, idsManager, mid: channelMid} = makeChannelIds(channel.channel_id);
const mid = channelMid(4819);
const pending = idsManager.generateTempMessageId(4819, channel.channel_id);
const button = {peer: channel, msg_id: 4819, button_id: 7};

function setup() {
  const manager = new AppSeamlessLoginManager();
  const invokeApi = vi.fn().mockResolvedValue({_: 'urlAuthResultDefault'});
  const saveApiUser = vi.fn();
  manager.setManagersAndAccountNumber({
    apiManager: {invokeApi},
    appUsersManager: {saveApiUser},
    appPeersManager: {getInputPeerById: (id: PeerId) => id === peerId ? channel : undefined},
    appMessagesManager: {
      isEphemeralMessageId,
      isEphemeralMessage,
      getMessageByPeer: (id: PeerId, messageId: number) => {
        if(id === peerId && messageId === pending) {
          return {_: 'message', pFlags: {ephemeral: true}, ephemeral_id: 0};
        }
      }
    }
  } as any, 1);
  return {manager, invokeApi, saveApiUser};
}

it.each([
  {source: 'link', args: [undefined, undefined, undefined] as const, target: {}},
  {source: 'button', args: [peerId, mid, 7] as const, target: button}
])('requests login from a $source and caches the bot for the consent prompt', async({args, target}) => {
  const {manager, invokeApi, saveApiUser} = setup();
  const request: UrlAuthResult.urlAuthResultRequest = {
    _: 'urlAuthResultRequest',
    pFlags: {request_write_access: true},
    bot: {_: 'user', id: 93, pFlags: {bot: true}},
    domain: 'shop.example'
  };
  invokeApi.mockResolvedValue(request);

  await manager.requestUrlAuth(url, ...args);
  expect(invokeApi).toHaveBeenCalledWith('messages.requestUrlAuth', expect.objectContaining({url, ...target}));
  expect(saveApiUser).toHaveBeenCalledWith(request.bot);
});

it.each([
  {source: 'link', write: undefined, phone: undefined},
  {source: 'link', write: true, phone: undefined},
  {source: 'button', write: undefined, phone: true},
  {source: 'button', write: true, phone: true}
])('accepts a $source with write=$write and phone=$phone', async({source, write, phone}) => {
  const {manager, invokeApi} = setup();
  const fromButton = source === 'button';
  const args: [PeerId | undefined, number | undefined, number | undefined] =
    fromButton ? [peerId, mid, 7] : [undefined, undefined, undefined];
  await manager.acceptUrlAuth(url, ...args, write, '07', phone);

  const target = fromButton ? button : {};
  expect(invokeApi).toHaveBeenCalledWith('messages.acceptUrlAuth', expect.objectContaining({
    url, ...target, match_code: '07'
  }));
  const params = invokeApi.mock.lastCall![1];
  expect(params.write_allowed ?? false).toBe(!!write);
  expect(params.share_phone_number ?? false).toBe(!!phone);
});

it('keeps button zero without granting write access in the plain prompt', async() => {
  const {manager, invokeApi} = setup();
  await manager.acceptUrlAuth(url, peerId, mid, 0, false);
  expect(invokeApi).toHaveBeenCalledWith('messages.acceptUrlAuth', expect.objectContaining({button_id: 0}));
  expect(invokeApi.mock.lastCall![1].write_allowed).toBeFalsy();
});

it('checks the exact code for the login link', async() => {
  const {manager, invokeApi} = setup();
  await manager.checkUrlAuthMatchCode(url, '07');
  expect(invokeApi).toHaveBeenCalledWith('messages.checkUrlAuthMatchCode', {url, match_code: '07'});
});

it.each([
  ['an uncached ephemeral ID', EPHEMERAL_MESSAGE_ID_OFFSET + 96],
  ['a pending ephemeral message', pending]
] as const)('blocks both login calls for %s', async(_, messageId) => {
  const {manager, invokeApi} = setup();
  await manager.requestUrlAuth(url, peerId, messageId, 7);
  await manager.acceptUrlAuth(url, peerId, messageId, 7, true, '07', true);
  expect(invokeApi).not.toHaveBeenCalled();
});
