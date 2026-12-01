import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {AppPollsManager} from '@appManagers/appPollsManager';
import type {ConfirmedPaymentResult} from '@components/chat/paidMessagesInterceptor';

/**
 * A paid poll the user can still undo is handed to the sending like any paid message with its payment, so that it
 * waits in the paid queue for the undo (`beforeMessageSending` queues what `confirmedPaymentResult.canUndo` says).
 * Without it the poll went out at once: Undo could not stop it, and a refusal (which gives back the stars held back for
 * it) followed by Undo (which gives them back too) left the shown balance above the real one.
 */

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
    // * what makes the poll itself does not matter here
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
