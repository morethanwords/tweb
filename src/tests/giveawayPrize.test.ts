import type {Message} from '@layer';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import showGiftLinkPopup from '@components/popups/giftLink';
import confirmationPopup from '@components/confirmationPopup';

/**
 * A winner of a giveaway is offered the prize to view only when it is a gift code: a giveaway of Stars has no code
 * to open, and "View prize" would open a gift link of nothing.
 */

const mocks = vi.hoisted(() => ({getGiveawayInfo: vi.fn()}));

vi.mock('@lib/rootScope', () => ({default: {addEventListener: () => {}, managers: {appPaymentsManager: {getGiveawayInfo: mocks.getGiveawayInfo}}}}));
vi.mock('@lib/appImManager', () => ({default: {}}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn(async() => {})}));
vi.mock('@components/popups/giftLink', () => ({default: vi.fn()}));
vi.mock('@components/appSelectPeers', () => ({default: class {}}));
vi.mock('@components/wrappers/localSticker', () => ({default: vi.fn()}));
vi.mock('@components/peerColors', () => ({setPeerColorToElement: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn(async() => document.createElement('span'))}));
vi.mock('@helpers/date', () => ({formatFullSentTime: () => 'date', formatMonthsDuration: () => 'duration'}));
vi.mock('@components/iconTsx', () => ({IconTsx: (): null => null}));

let onGiveawayClick: typeof import('@components/chat/giveaway').onGiveawayClick;

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  // what the handler's imports load on their own (language data, emoji) is not this test's business
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
  ({onGiveawayClick} = await import('@components/chat/giveaway'));
}, 60_000);

const message = (media: any) => ({_: 'message', peerId: -100, mid: 1, media}) as Message.message;

const winnerInfo = (extra: object) => ({
  _: 'payments.giveawayInfoResults',
  pFlags: {winner: true},
  start_date: 1,
  finish_date: 2,
  winners_count: 1,
  ...extra
});

beforeEach(() => {
  vi.mocked(showGiftLinkPopup).mockClear();
  vi.mocked(confirmationPopup).mockClear();
});

test('a winner of a gift code is offered the prize, and it opens', async() => {
  mocks.getGiveawayInfo.mockResolvedValue(winnerInfo({gift_code_slug: 'slug'}));
  await onGiveawayClick(message({_: 'messageMediaGiveaway', pFlags: {}, channels: [-100], quantity: 1, months: 3, until_date: 3}));

  expect(vi.mocked(confirmationPopup).mock.calls[0][0].button).toEqual({langKey: 'BoostingGiveawayViewPrize'});
  expect(showGiftLinkPopup).toHaveBeenCalledWith('slug');
});

test('a winner of Stars is not offered a prize to view', async() => {
  mocks.getGiveawayInfo.mockResolvedValue(winnerInfo({stars_prize: 100}));
  await onGiveawayClick(message({_: 'messageMediaGiveaway', pFlags: {}, channels: [-100], quantity: 1, months: 0, stars: 100, until_date: 3}));

  expect(vi.mocked(confirmationPopup).mock.calls[0][0].button).toEqual({langKey: 'OK', isCancel: true});
  expect(showGiftLinkPopup).not.toHaveBeenCalled();
});
