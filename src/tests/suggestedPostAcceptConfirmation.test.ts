// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';
import {afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi} from 'vitest';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  appConfig: {} as MTAppConfig,
  confirmationPopup: vi.fn(),
  canManageDirectMessages: vi.fn(),
  toggleSuggestedPostApproval: vi.fn(),
  toastError: vi.fn()
}));

vi.mock('@lib/solidjs/hotReloadGuard', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@lib/solidjs/hotReloadGuard')>();
  return {
    ...actual,
    useHotReloadGuard: () => ({
      rootScope: {
        managers: {
          appPeersManager: {canManageDirectMessages: mocks.canManageDirectMessages},
          monoforumDialogsStorage: {toggleSuggestedPostApproval: mocks.toggleSuggestedPostApproval}
        }
      },
      useAppConfig: () => mocks.appConfig
    })
  };
});
vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: unknown) => managers}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
vi.mock('@helpers/date', async(importOriginal) => ({
  ...(await importOriginal<typeof import('@helpers/date')>()),
  formatFullSentTime: () => {
    const fragment = document.createDocumentFragment();
    fragment.append('the date');
    return fragment;
  }
}));
vi.mock('@components/wrappers/peerTitle', () => ({
  default: async() => Object.assign(document.createElement('span'), {textContent: 'Crypto'})
}));

import type {StarsAmount} from '@layer';
import {reconcilePeer} from '@stores/peers';
import {FormatterArguments, i18n} from '@lib/langPack';

let SuggestedPostReplyMarkupContent: typeof import('@components/chat/bubbleParts/suggestedPostReplyMarkupContent').default;

const SCHEDULE_DATE = 2_000_000_000;

async function accept(price: StarsAmount | undefined, scheduleDate?: number) {
  const element = new SuggestedPostReplyMarkupContent;
  element.feedProps({
    chat: {} as any,
    message: {
      _: 'message',
      mid: 10,
      peerId: -5 as PeerId,
      fromId: -6 as PeerId,
      suggested_post: {_: 'suggestedPost', pFlags: {}, price, schedule_date: scheduleDate}
    } as any
  });
  document.body.append(element);
  const button = [...element.querySelectorAll('button, .reply-markup-button, [class*="Button"]')]
  .find((node) => node.textContent.includes('Accept')) as HTMLElement;
  button.click();
  await vi.waitFor(() => expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1));
  const options = mocks.confirmationPopup.mock.calls[0][0];
  const text = (options.descriptionLangArgs as (Node | string | number)[])
  .map((arg) => typeof(arg) === 'object' ? arg.textContent : String(arg)).join(' | ');
  element.remove();
  return {key: options.descriptionLangKey as string, args: options.descriptionLangArgs as FormatterArguments, text};
}

describe('a suggested post\'s Accept, by the subscriber who pays', () => {
  beforeAll(async() => {
    stubBrowserGlobals();
    applyLocalLangPack();
    SuggestedPostReplyMarkupContent = (await import('@components/chat/bubbleParts/suggestedPostReplyMarkupContent')).default;
  }, 120e3);

  beforeEach(() => {
    mocks.confirmationPopup.mockReset().mockResolvedValue(undefined);
    mocks.canManageDirectMessages.mockResolvedValue(false);
    mocks.toggleSuggestedPostApproval.mockReset().mockResolvedValue(undefined);
    mocks.toastError.mockReset();
    vi.spyOn(Date, 'now').mockReturnValue((SCHEDULE_DATE - 3600) * 1000);
  });

  afterEach(() => {
    vi.mocked(Date.now).mockRestore();
  });

  it('names the Stars it pays and when the post goes out', async() => {
    const {key, text} = await accept({_: 'starsAmount', amount: 100000, nanos: 0}, SCHEDULE_DATE);

    expect(key).toBe('SuggestedPosts.AcceptOfferDescription.ForSubscriberPaid');
    expect(text.replace(/\D/g, '')).toContain('100000');
    expect(text).toContain('Stars');
    expect(text).toContain('the date');
  });

  it('keeps naming when the post goes out after the language is applied again', async() => {
    const {key, args} = await accept({_: 'starsAmount', amount: 100000, nanos: 0}, SCHEDULE_DATE);
    const description = i18n(key as any, args);
    document.body.append(description);
    expect(description.textContent).toContain('the date');

    applyLocalLangPack();
    expect(description.textContent).toContain('the date');
    description.remove();
  });

  it('names the TON it pays, for a post that goes out at once', async() => {
    const {key, text} = await accept({_: 'starsTonAmount', amount: 50_000_000_000});

    expect(key).toBe('SuggestedPosts.AcceptOfferDescription.ForSubscriberPaidNow');
    expect(text).toContain('50 Grams');
  });

  it('says that the server refused it, and leaves the question for another try', async() => {
    const refusal = {type: 'CHAT_ADMIN_REQUIRED'};
    mocks.toggleSuggestedPostApproval.mockRejectedValue(refusal);
    await accept(undefined);

    const {button} = mocks.confirmationPopup.mock.calls[0][0];
    expect(await button.callback()).toBe(false);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
    expect(mocks.toastError.mock.calls[0][0]).toBe(refusal);

    mocks.toggleSuggestedPostApproval.mockResolvedValue(undefined);
    expect(await button.callback()).not.toBe(false);
  });

  it('neither accepts nor says anything when the confirmation is dismissed', async() => {
    mocks.confirmationPopup.mockRejectedValue(undefined);
    await accept(undefined);
    await new Promise((resolve) => setTimeout(resolve));

    expect(mocks.toggleSuggestedPostApproval).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('tells the channel what it gets after the commission, with no more than hundredths of a Star', async() => {
    mocks.canManageDirectMessages.mockResolvedValue(true);
    const {key, text} = await accept({_: 'starsAmount', amount: 1000, nanos: 0}, SCHEDULE_DATE);
    expect(key).toBe('SuggestedPosts.AcceptOfferDescription.ForAdminPaid');
    expect(text).toContain('| 850 Stars |');
  });

  it('tells the channel the Grams it gets after the commission', async() => {
    mocks.canManageDirectMessages.mockResolvedValue(true);
    const {key, text} = await accept({_: 'starsTonAmount', amount: 50_000_000_000}, SCHEDULE_DATE);
    expect(key).toBe('SuggestedPosts.AcceptOfferDescription.ForAdminPaid');
    expect(text).toContain('| 42.5 Grams | 85% |');
  });

  it.each<[StarsAmount, string]>([
    [{_: 'starsAmount', amount: 9, nanos: 0}, '7.65 Stars'],
    [{_: 'starsTonAmount', amount: 50_000_000_000}, '42.5 Grams']
  ])('tells the same where the time is chosen', async(price, expected) => {
    const content = new (await import('@components/chat/bubbleParts/suggestedPostAcceptWithTimePopup/content')).default;
    content.feedProps({peerId: -5 as PeerId, message: {_: 'message', fromId: -6 as PeerId} as any, price, onFinish: () => {}});
    document.body.append(content);
    expect(content.textContent).toContain(expected);
    content.remove();
  });

  it('takes a share of zero for what it is', async() => {
    mocks.canManageDirectMessages.mockResolvedValue(true);
    mocks.appConfig = {ton_suggested_post_commission_permille: 0} as MTAppConfig;
    onTestFinished(() => {
      mocks.appConfig = {} as MTAppConfig;
    });
    const {text} = await accept({_: 'starsTonAmount', amount: 50_000_000_000}, SCHEDULE_DATE);
    expect(text).toContain('| 0% |');
  });

  it('asks only about publishing when the post is free', async() => {
    const {key, text} = await accept(undefined);

    expect(key).toBe('SuggestedPosts.AcceptOfferDescription.ForSubscriber');
    expect(text).toBe('Crypto');
  });
});

describe('a suggested post\'s buttons', () => {
  const MONOFORUM_ID = 5 as ChatId, CHANNEL_ID = 6 as ChatId;

  beforeAll(async() => {
    stubBrowserGlobals();
    applyLocalLangPack();
    SuggestedPostReplyMarkupContent = (await import('@components/chat/bubbleParts/suggestedPostReplyMarkupContent')).default;
  }, 120e3);

  const setAdminRights = (pFlags: Record<string, true>) => {
    reconcilePeer(CHANNEL_ID.toPeerId(true), {_: 'channel', id: CHANNEL_ID, pFlags: {broadcast: true}, admin_rights: {_: 'chatAdminRights', pFlags}} as any);
  };

  function buttonsFor(canManageDirectMessages: boolean, adminRights: Record<string, true>, laterRights?: Record<string, true>) {
    reconcilePeer(MONOFORUM_ID.toPeerId(true), {_: 'channel', id: MONOFORUM_ID, pFlags: {monoforum: true}, linked_monoforum_id: CHANNEL_ID} as any);
    setAdminRights(adminRights);
    const element = new SuggestedPostReplyMarkupContent;
    element.feedProps({
      chat: {peerId: MONOFORUM_ID.toPeerId(true), canManageDirectMessages} as any,
      message: {_: 'message', mid: 10, peerId: MONOFORUM_ID.toPeerId(true), suggested_post: {_: 'suggestedPost', pFlags: {}}} as any
    });
    document.body.append(element);
    if(laterRights) setAdminRights(laterRights);
    const buttons = [...element.querySelectorAll('.reply-markup-button')];
    const texts = buttons.map((button) => button.querySelector('.i18n')!.textContent);
    const lastClasses = buttons[buttons.length - 1].className;
    element.remove();
    return {texts, lastClasses};
  }

  const ALL = ['Reject', 'Accept', 'Suggest Changes'];

  it.each([
    ['an admin who may post in the channel', true, {manage_direct_messages: true, post_messages: true}, ALL],
    ['an admin who may only answer direct messages', true, {manage_direct_messages: true}, ['Reject']],
    ['the subscriber', false, {}, ALL]
  ] as [string, boolean, Record<string, true>, string[]][])('for %s', (_, canManage, rights, expected) => {
    const {texts, lastClasses} = buttonsFor(canManage, rights);
    expect(texts).toEqual(expected);
    expect(lastClasses).toContain('is-last');
  });

  it('follow the right to post, given while the post is on the screen', () => {
    const rights = {manage_direct_messages: true} as const;
    expect(buttonsFor(true, rights, {...rights, post_messages: true}).texts).toEqual(ALL);
  });
});
