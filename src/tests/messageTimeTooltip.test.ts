// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {getFullDate} from '@helpers/date/getFullDate';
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
}, 60_000);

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
