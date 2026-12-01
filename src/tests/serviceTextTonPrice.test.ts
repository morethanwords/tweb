import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {Message, MessageAction, StarGift, StarsAmount} from '@layer';

// no server to name the peer, no workers to start
vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => 'Alice'}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));

const PEER_ID = 2 as PeerId;

const TON: StarsAmount = {_: 'starsTonAmount', amount: '5000000000'};
// * \u00a0 separates the thousands of Stars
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

function makeMessage(action: MessageAction, out?: boolean): Message.messageService {
  return {
    _: 'messageService',
    pFlags: out ? {out: true} : {},
    id: 10,
    mid: 10,
    peerId: PEER_ID,
    fromId: PEER_ID,
    peer_id: {_: 'peerUser', user_id: PEER_ID as UserId},
    date: 1,
    action
  } as Message.messageService;
}

describe('a TON price in service message texts', () => {
  let text: (action: MessageAction, out?: boolean) => Promise<string>;

  beforeAll(async() => {
    stubBrowserGlobals();
    const {default: wrapMessageActionTextNew} = await import('@components/wrappers/messageActionTextNew');
    const {default: I18n} = await import('@lib/langPack');
    const {default: rootScope} = await import('@lib/rootScope');

    vi.spyOn(rootScope, 'dispatchEvent').mockImplementation((() => {}) as any);
    await I18n.getCacheLangPackAndApply();

    text = async(action, out) => {
      const [element, plain] = await Promise.all([
        wrapMessageActionTextNew({message: makeMessage(action, out)}),
        wrapMessageActionTextNew({message: makeMessage(action, out), plain: true})
      ]);

      // the notification reads what the bubble reads
      expect(plain).toBe(element.textContent);
      return plain;
    };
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
    expect(await text(declined(STARS))).toBe('Alice rejected your offer of Plush Pepe #1 for 5\u00a0000 Stars');
  });

  it('reads the reward for a suggested post the same way', async() => {
    const success = (price: StarsAmount): MessageAction => ({_: 'messageActionSuggestedPostSuccess', price});

    expect(await text(success(TON))).toContain('5 Grams');
    expect(await text(success(STARS))).toContain('5\u00a0000 Stars');
  });
});
