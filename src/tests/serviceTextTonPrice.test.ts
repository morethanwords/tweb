// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import loadServiceText from '@/tests/helpers/serviceText';
import {MessageAction, StarGift, StarsAmount} from '@layer';

vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => 'Alice'}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));

const PEER_ID = 2 as PeerId;

const TON: StarsAmount = {_: 'starsTonAmount', amount: '5000000000'};
const STARS: StarsAmount = {_: 'starsAmount', amount: 5000, nanos: 0};

const gift = {
  _: 'starGiftUnique',
  pFlags: {},
  id: '1',
  title: 'Plush Pepe',
  slug: 'PlushPepe-1',
  num: 1,
  attributes: []
} as any as StarGift.starGiftUnique;

describe('a TON price in service message texts', () => {
  let text: (action: MessageAction, out?: boolean) => Promise<string>;

  beforeAll(async() => {
    ({text} = await loadServiceText(PEER_ID));
  });

  it('reads an offer for a gift in Grams, not in nanotons of Stars', async() => {
    const offer = (price: StarsAmount): MessageAction => ({
      _: 'messageActionStarGiftPurchaseOffer',
      pFlags: {},
      gift,
      price,
      expires_at: 2
    });

    expect(await text(offer(TON))).toBe('Alice offered you 5 Grams for Plush Pepe #1');
    expect(await text(offer(TON), true)).toBe('You offered Alice 5 Grams for Plush Pepe #1');
    expect(await text(offer(STARS))).toBe('Alice offered you 5\u00a0000 Stars for Plush Pepe #1');
  });

  it('reads a declined or expired offer the same way', async() => {
    const declined = (price: StarsAmount, expired?: boolean): MessageAction => ({
      _: 'messageActionStarGiftPurchaseOfferDeclined',
      pFlags: expired ? {expired: true} : {},
      gift,
      price
    });

    expect(await text(declined(TON))).toBe('Alice rejected your offer of Plush Pepe #1 for 5 Grams');
    expect(await text(declined(TON), true)).toBe('You rejected Alice\'s offer to buy your Plush Pepe #1 for 5 Grams');
    expect(await text(declined(TON, true))).toBe('Your offer to Alice has expired. 5 Grams for Plush Pepe #1');
    expect(await text(declined(TON, true), true)).toBe('Alice\'s offer has expired. 5 Grams for Plush Pepe #1');
    expect(await text(declined(STARS))).toBe('Alice rejected your offer of Plush Pepe #1 for 5\u00a0000 Stars');
  });

  it('reads the reward for a suggested post the same way', async() => {
    const success = (price: StarsAmount): MessageAction => ({_: 'messageActionSuggestedPostSuccess', price});

    expect(await text(success(TON))).toContain('5 Grams');
    expect(await text(success(STARS))).toContain('5\u00a0000 Stars');
  });

  it('says who undid a paid suggested post, naming no currency the action does not tell', async() => {
    const refund = (byPayer?: boolean): MessageAction => ({
      _: 'messageActionSuggestedPostRefund',
      pFlags: byPayer ? {payer_initiated: true} : {}
    });

    const byPayer = await text(refund(true));
    const byDeletion = await text(refund());
    expect(byPayer).toContain('requested a refund');
    expect(byDeletion).toContain('was deleted too early');
    expect(byPayer + byDeletion).not.toMatch(/stars|grams/i);
  });
});
