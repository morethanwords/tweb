// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {AppPollsManager} from '@appManagers/appPollsManager';
import addPaidServiceMessage from '@components/chat/bubbleParts/paidServiceMessage';
import I18n from '@lib/langPack';
import apiError from '@/tests/helpers/apiError';

vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn()}));

const PEER_ID = (42 as UserId).toPeerId(false);

async function refusePoll(description?: Promise<never>) {
  const tryRegisterRequest = vi.fn();
  const cancelPendingMessage = vi.fn();
  const message: any = {_: 'message', random_id: '1', pFlags: {}};
  const manager = Object.assign(new AppPollsManager(), {
    appPeersManager: {getPeerMigratedTo: (): PeerId | undefined => undefined},
    appMessagesManager: {
      stripEphemeralReply: vi.fn(),
      checkSendOptions: vi.fn(),
      generateOutgoingMessage: () => message,
      beforeMessageSending: (message: any) => message.send(),
      repayRequestHandler: {tryRegisterRequest},
      cancelPendingMessage,
      releaseTemporaryMediaCache: vi.fn(),
      toggleError: vi.fn()
    },
    startUploadingAllPollMedia: () => ({pollOptions: new Map(), description: description && {deferred: description, cancel: vi.fn()}}),
    parseAllPollMarkdown: () => ({description: {text: '', entities: []}}),
    makePollMedia: () => ({messageMedia: {_: 'messageMediaPoll', poll: {id: 1}}}),
    invokeSendPoll: vi.fn().mockRejectedValue(apiError('POLL_ANSWERS_INVALID'))
  } as any) as AppPollsManager;

  await manager.sendPollMessage({peerId: PEER_ID}, {pollOptions: []} as any);
  await vi.waitFor(() => expect(tryRegisterRequest).toHaveBeenCalledOnce());
  return {manager, tryRegisterRequest, cancelPendingMessage};
}

test('a poll sent again takes the place of the one that was not sent', async() => {
  const {manager, tryRegisterRequest, cancelPendingMessage} = await refusePoll();
  expect(tryRegisterRequest).toHaveBeenCalledWith(expect.objectContaining({canResend: true}));
  expect(cancelPendingMessage).not.toHaveBeenCalled();

  const sendAgain = vi.spyOn(manager, 'sendPollMessage').mockResolvedValue(undefined);
  tryRegisterRequest.mock.lastCall![0].repayCallback({clearDraft: false});
  expect(cancelPendingMessage).toHaveBeenCalledWith('1', true);
  expect(sendAgain).toHaveBeenCalledOnce();
});

test('a poll whose picture did not upload is not offered to be sent again', async() => {
  const upload = Promise.reject(apiError('PHOTO_INVALID_DIMENSIONS'));
  const {tryRegisterRequest} = await refusePoll(upload);
  expect(tryRegisterRequest).toHaveBeenCalledWith(expect.objectContaining({canResend: false}));
});

test.each([
  ['refused for its price', apiError('ALLOW_PAYMENT_REQUIRED_20', 403), 'PaidMessages.FailedToPayForMessage'],
  ['refused for another reason', apiError('CHAT_WRITE_FORBIDDEN', 403), 'PaidMessages.YouPaidToSendMessages'],
  ['sent', undefined, 'PaidMessages.YouPaidToSendMessages']
])('a paid message %s says it was not paid for only when Stars were what it lacked', async(_, error, key) => {
  const bubble = document.createElement('div');
  await addPaidServiceMessage({
    isAnyGroup: false,
    bubble,
    message: {_: 'message', pFlags: {}, paid_message_stars: 20, error} as any,
    our: true,
    peerId: PEER_ID
  });
  const element = bubble.querySelector<HTMLElement>('.service-msg-i18n-element')!;
  expect((I18n.weakMap.get(element) as {key?: string}).key).toBe(key);
});
