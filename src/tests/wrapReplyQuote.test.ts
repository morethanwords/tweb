// @vitest-environment ./src/tests/domEnv.ts
import {beforeAll, describe, expect, it, vi} from 'vitest';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import type {MessageReplyHeader} from '@layer';
import type wrapReplyType from '@components/wrappers/reply';

vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({})}}));
vi.mock('@components/ripple', () => ({default: () => {}}));

let wrapReply: typeof wrapReplyType;

beforeAll(async() => {
  stubBrowserGlobals();
  ({default: wrapReply} = await import('@components/wrappers/reply'));
}, 120e3);

async function getSubtitle(options: Partial<Parameters<typeof wrapReplyType>[0]>) {
  const {container, fillPromise} = wrapReply({title: 'Title', ...options} as Parameters<typeof wrapReplyType>[0]);
  await fillPromise;
  return container.querySelector('.reply-subtitle')?.textContent;
}

function makeDeletedReply(changes: Partial<MessageReplyHeader.messageReplyHeader> = {}): MessageReplyHeader.messageReplyHeader {
  return {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 1, reply_to_msg_deleted: true, ...changes};
}

describe('the second line of a reply', () => {
  it('shows the quote of a deleted message', async() => {
    expect(await getSubtitle({
      replyHeader: makeDeletedReply({pFlags: {quote: true}, quote_text: 'the quoted words'}),
      isQuote: true
    })).toBe('the quoted words');
  });

  it('does not show the quote while the message, which may be withheld, is loading', async() => {
    expect(await getSubtitle({
      replyHeader: makeDeletedReply({pFlags: {quote: true}, quote_text: 'the quoted words', reply_to_msg_deleted: undefined})
    })).toBeUndefined();
  });

  it('shows a quote given without a message', async() => {
    expect(await getSubtitle({quote: {text: 'what it was before'}})).toBe('what it was before');
  });

  it('is absent when a deleted message was not quoted', async() => {
    expect(await getSubtitle({replyHeader: makeDeletedReply()})).toBeUndefined();
  });
});
