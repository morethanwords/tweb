// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {onTestFinished} from 'vitest';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {getFullDate} from '@helpers/date/getFullDate';
import {restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';
import {SEND_WHEN_ONLINE_TIMESTAMP} from '@appManagers/constants';
import {ChatType} from '@components/chat/chatType';
import type Chat from '@components/chat/chat';
import type BubbleGroups from '@components/chat/bubbleGroups';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import {getMiddleware} from '@helpers/middleware';
import type {Message} from '@layer';
import type {MessageRender as MessageRenderType} from '@components/chat/messageRender';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@stores/appState', async(importOriginal) => ({
  ...await importOriginal<typeof import('@stores/appState')>(),
  useAppConfig: () => ({})
}));

let MessageRender: typeof MessageRenderType;

beforeAll(async() => {
  stubBrowserGlobals();
  ({MessageRender} = await import('@components/chat/messageRender'));
}, 240_000);

afterEach(restoreDeviceClock);

const at = (...date: [number, number, number, number, number, number]) => new Date(...date).getTime() / 1000;

test('the hint over the time of a saved message has the date the original was sent', () => {
  const sent = new Date(2025, 4, 1, 10, 20, 30), saved = new Date(2026, 1, 1);
  const message = {
    _: 'message',
    pFlags: {},
    id: 1,
    mid: 1,
    peerId: (1 as UserId).toPeerId(false),
    message: '',
    date: saved.getTime() / 1000,
    fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: sent.getTime() / 1000, saved_date: saved.getTime() / 1000}
  } as any as Message.message;

  const time = MessageRender.setTime({chat: {getPostAuthor: () => undefined}, chatType: 'chat' as any, message, isOut: false} as any);
  const title = time.title || time.querySelector<HTMLElement>('[title]')!.title;
  expect(title.split('\n')).toEqual([getFullDate(saved), `Original: ${getFullDate(sent)}`]);
});

describe('scheduled bubbles', () => {
  let chat: Chat;
  let groups: BubbleGroups;

  beforeAll(async() => {
    const {default: ChatBubbles} = await import('@components/chat/bubbles');
    const {default: BubbleGroups} = await import('@components/chat/bubbleGroups');
    chat = {type: ChatType.Scheduled, getPostAuthor: () => undefined, isOutMessage: () => true} as Partial<Chat> as Chat;
    chat.bubbles = Object.assign(Object.create(ChatBubbles.prototype), {chat});
    groups = new BubbleGroups(chat);
  }, 240_000);

  function scheduled(date: number, mid = 1): Message.message {
    return {
      _: 'message', pFlags: {out: true, is_scheduled: true}, id: mid, mid,
      peer_id: {_: 'peerUser', user_id: 42}, peerId: (42 as UserId).toPeerId(false), message: 'Hi', date
    };
  }

  function render(message: Message.message) {
    return MessageRender.setTime({chat, chatType: chat.type, message, isOut: true, middleware: getMiddleware().get()});
  }

  test.each([[1, -1], [-1, 1], [29, -29], [30, 30], [61, -1]])('shows the chosen minute with a server offset of %i s', (offset, keptShift) => {
    skewDeviceClock(-offset);
    const picked = at(2027, 2, 5, 14, 30, 0);
    const message = scheduled(picked + keptShift);
    const shown = render(message).querySelector<HTMLElement>('.time-inner')!;
    expect([shown.textContent, shown.title]).toEqual([expect.stringMatching(/(?:14|02):30/), getFullDate(new Date(2027, 2, 5, 14, 30, 0))]);
  });

  test('midnight starts the chosen day, keeping messages in order even at the same second', () => {
    skewDeviceClock(-1);
    const midnight = at(2027, 2, 5, 0, 0, 0);
    const item = (mid: number, date: number) => groups.createItem(document.createElement('div'), scheduled(date, mid), false);
    const first = item(1, midnight - 1);
    expect(first.dateTimestamp).toBe(midnight * 1000);
    expect(first.groupMid).toBeLessThan(item(2, midnight - 1).groupMid!);
    expect(first.groupMid).toBeLessThan(item(1, midnight).groupMid!);
  });

  test.each([false, true])('shows 23:59:59 without rounding to midnight (video processing: %s)', (processing) => {
    skewDeviceClock(-1);
    const message = scheduled(at(2027, 2, 5, 23, 59, processing ? 59 : 58));
    if(processing) message.pFlags.video_processing_pending = true;
    expect(render(message).querySelector<HTMLElement>('.time-inner')!.title).toBe(getFullDate(new Date(2027, 2, 5, 23, 59, 59)));
  });

  test('when online has no clock or date, but a forward keeps the original date in its hint', () => {
    skewDeviceClock(-1);
    const message = scheduled(SEND_WHEN_ONLINE_TIMESTAMP);
    const time = render(message);
    expect([time.textContent, time.querySelector<HTMLElement>('.time-inner')!.title]).toEqual(['', '']);

    const bubble = makeMessageBubble(message.peerId!, message.mid!);
    bubble.middlewareHelper = getMiddleware();
    bubble.append(bubble.timeSpan = time);
    document.body.append(bubble);
    onTestFinished(() => bubble.remove());
    chat.bubbles['setBubbleSendingStatus'](bubble, 'sent', true);
    message.fwd_from = {_: 'messageFwdHeader', pFlags: {}, date: at(2025, 4, 1, 10, 20, 30)};
    chat.bubbles['updateSolidMessageBodyTime'](bubble, message);
    const inner = time.querySelector<HTMLElement>('.time-inner')!;
    expect(inner.title).toBe(`Original: ${getFullDate(new Date(2025, 4, 1, 10, 20, 30))}`);
    expect(inner.querySelector('.time-sending-status')).not.toBeNull();
  });
});
