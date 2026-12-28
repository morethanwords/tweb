// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';
import {makeOutgoingMessageManager, makeSuggestingInput} from '@/tests/helpers/suggestedPosts';
import SuggestPostPopupContent from '@components/chat/suggestPostPopup/content';

const mocks = vi.hoisted(() => ({showSuggestPostPopup: vi.fn()}));

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@stores/stars', () => ({default: () => () => 0}));
vi.mock('@components/popups/datePicker', () => ({default: vi.fn()}));
vi.mock('@components/chat/suggestPostPopup', () => ({default: mocks.showSuggestPostPopup}));
vi.mock('@lib/solidjs/hotReloadGuard', async(importOriginal) => ({
  ...await importOriginal<typeof import('@lib/solidjs/hotReloadGuard')>(),
  useHotReloadGuard: () => ({useAppConfig: () => ({})})
}));

const TON_PRICE = {_: 'starsTonAmount', amount: '2500000000'} as const;

describe('changes suggested for a post with a price in TON', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function suggestChanges() {
    applyLocalLangPack();
    const input = makeSuggestingInput({price: TON_PRICE});
    input.initSuggestPostChange(1);
    const manager = makeOutgoingMessageManager({getServerTime: () => 1_800_000_000});
    return {
      input,
      openTerms: async() => {
        await input.openSuggestPostPopup(input.suggestedPost);
        const content = new SuggestPostPopupContent;
        content.feedProps(mocks.showSuggestPostPopup.mock.lastCall![0]);
        document.body.replaceChildren(content);
        return {
          text: () => content.textContent,
          removePrice: () => content.querySelector<HTMLElement>('[aria-label="Remove"]')!.click(),
          enterStars: (stars: string) => {
            const field = content.querySelector('input')!;
            field.value = stars;
            field.dispatchEvent(new Event('input', {bubbles: true}));
          },
          offer: () => content.querySelector<HTMLElement>('.btn-primary')!.click()
        };
      },
      // * the terms go to the worker with the message: they have to survive the copy
      sentPrice: () => manager.generateOutgoingMessage(
        (2 as UserId).toPeerId(false),
        {suggestedPost: structuredClone(input.suggestedPost)} as any
      ).suggested_post!.price,
      shownTerms: () => (input as any).setTopInfo.mock.lastCall[0].subtitle.textContent as string
    };
  }

  test('keep the price, and show it over the field', () => {
    const {sentPrice, shownTerms} = suggestChanges();

    expect(sentPrice()).toEqual(TON_PRICE);
    expect(shownTerms()).toContain('2.5 Grams');
  });

  test('show it among the terms, and keep it when they are left as they are', async() => {
    const {openTerms, sentPrice, shownTerms} = suggestChanges();
    const terms = await openTerms();
    expect(terms.text()).toContain('2.5 Grams');
    terms.offer();

    expect(sentPrice()).toEqual(TON_PRICE);
    expect(shownTerms()).toContain('2.5 Grams');
  });

  test('go without a price once it is removed', async() => {
    const {openTerms, sentPrice, shownTerms} = suggestChanges();
    const terms = await openTerms();
    terms.removePrice();
    expect(terms.text()).not.toContain('Grams');
    terms.offer();

    expect(sentPrice()).toBeUndefined();
    expect(shownTerms()).not.toContain('Grams');
  });

  test('replace it by a price in Stars, for good', async() => {
    const {openTerms, sentPrice, shownTerms} = suggestChanges();
    const terms = await openTerms();
    terms.enterStars('50');
    expect(terms.text()).not.toContain('Grams');
    terms.offer();
    expect(sentPrice()).toEqual({_: 'starsAmount', amount: 50, nanos: 0});
    expect(shownTerms()).toContain('50 Stars');

    const reopened = await openTerms();
    reopened.enterStars('');
    reopened.offer();
    expect(sentPrice()).toBeUndefined();
  });

  test('are not set in a chat opened while the terms were on screen', async() => {
    const {input, openTerms} = suggestChanges();
    const terms = await openTerms();
    const before = input.suggestedPost;
    input.chat.middlewareHelper.clean();
    terms.offer();

    expect(input.suggestedPost).toBe(before);
    expect((input as any).setTopInfo).toHaveBeenCalledTimes(1);
  });
});
