import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {AppPollsManager} from '@appManagers/appPollsManager';
import type {ConfirmedPaymentResult} from '@components/chat/paidMessagesInterceptor';

function sendPoll(confirmedPaymentResult: ConfirmedPaymentResult) {
  const message = {_: 'message', mid: 1, random_id: '1'};
  const beforeMessageSending = vi.fn();
  const polls = new AppPollsManager() as any;
  Object.assign(polls, {
    appPeersManager: {getPeerMigratedTo: (): PeerId => undefined},
    appMessagesManager: {
      stripEphemeralReply: vi.fn(),
      checkSendOptions: vi.fn(),
      generateOutgoingMessage: () => message,
      beforeMessageSending
    },
    startUploadingAllPollMedia: (): object => ({pollOptions: new Map()}),
    parseAllPollMarkdown: (): object => ({description: {text: '', entities: []}}),
    makePollMedia: (): object => ({messageMedia: {_: 'messageMediaPoll', poll: {id: '1'}}})
  });

  return polls.sendPollMessage({peerId: (42 as UserId).toPeerId(false), confirmedPaymentResult}, {pollOptions: []})
  .then(() => beforeMessageSending.mock.calls.map(([sent, options]) => [sent === message, options.confirmedPaymentResult]));
}

describe('A paid poll', () => {
  it('that can be undone waits for its undo like any paid message', async() => {
    const payment = {starsAmount: 100, canUndo: true};
    expect(await sendPoll(payment)).toEqual([[true, payment]]);
  });
});
