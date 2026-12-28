// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {ChatType} from '@components/chat/chatType';

vi.mock('@lib/apiManagerProxy', () => ({default: new Proxy({}, {get: () => (): undefined => undefined})}));
vi.mock('@lib/widgetSandbox/payload', () => ({
  whenWidgetRenderingEnabled: () => true,
  getWidgetSource: () => Promise.resolve('<div></div>')
}));
vi.mock('@lib/widgetSandbox/messageWidget', () => ({getWidgetData: () => ({})}));
vi.mock('@lib/widgetSandbox/runtime', async(importOriginal) => ({
  ...(await importOriginal<typeof import('@lib/widgetSandbox/runtime')>()),
  isWidgetSandboxSupported: () => true
}));
vi.mock('@components/wrappers/video', async(importOriginal) => ({
  ...(await importOriginal<typeof import('@components/wrappers/video')>()),
  default: () => Promise.resolve({})
}));

describe('the inline helper\'s widget previews', () => {
  let InlineHelper: typeof import('@components/chat/inlineHelper').default;
  let AutocompleteHelper: typeof import('@components/chat/autocompleteHelper').default;
  let AutocompleteHelperController: typeof import('@components/chat/autocompleteHelperController').default;
  const previews = {mounted: 0, disposed: 0};

  beforeAll(async() => {
    stubBrowserGlobals();
    const {default: animationIntersector} = await import('@components/animationIntersector');
    const add = animationIntersector.addAnimation.bind(animationIntersector);
    const remove = animationIntersector.removeAnimationByPlayer.bind(animationIntersector);
    const widgets = new Set<unknown>();
    vi.spyOn(animationIntersector, 'addAnimation').mockImplementation((options) => {
      if(options.type === 'widget') {
        widgets.add(options.animation);
        ++previews.mounted;
      }
      return add(options);
    });
    vi.spyOn(animationIntersector, 'removeAnimationByPlayer').mockImplementation((animation) => {
      if(widgets.delete(animation)) ++previews.disposed;
      return remove(animation);
    });
    InlineHelper = (await import('@components/chat/inlineHelper')).default;
    AutocompleteHelper = (await import('@components/chat/autocompleteHelper')).default;
    AutocompleteHelperController = (await import('@components/chat/autocompleteHelperController')).default;
    // * the previews load it as they are drawn: the first load of all it needs is longer than a test waits
    await import('@components/widgetSandbox/widgetBlock');
  }, 120_000);

  const widgetResult = (id: string) => ({
    _: 'botInlineResult',
    id,
    type: 'article',
    title: 'Widget ' + id,
    send_message: {_: 'botInlineMessageWidget', pFlags: {}, width: 0, height: 0, payload: new Uint8Array([1])}
  });

  const setUp = () => {
    const appendTo = document.createElement('div');
    document.body.append(appendTo);
    const controller = new AutocompleteHelperController();
    const managers: any = {
      appUsersManager: {resolveUsername: () => Promise.resolve({_: 'user', id: 7, pFlags: {bot: true}})},
      appInlineBotsManager: {getInlineResults: () => Promise.resolve({query_id: 1, pFlags: {}, results: [widgetResult('a'), widgetResult('b')]})}
    };
    const helper = new InlineHelper(appendTo, controller, {} as any, managers);
    const other = new AutocompleteHelper({appendTo, controller, listType: 'y', onSelect: () => true});
    return {controller, helper, other};
  };

  const settle = (mounted: number) => vi.waitFor(() => expect(previews.mounted).toBe(mounted), 10_000);

  afterEach(() => {
    previews.mounted = previews.disposed = 0;
    document.body.replaceChildren();
  });

  it('go as another helper\'s suggestions take its place', async() => {
    const {controller, helper, other} = setUp();
    const {renderPromise} = await helper._checkQuery(10 as PeerId, 'bot', 'q', true);
    await renderPromise;
    await settle(2);
    expect(previews.disposed).toBe(0);

    controller.hideOtherHelpers(new Set([other]));
    expect(previews.disposed).toBe(2);
  });

  it('go as the next set of results is shown', async() => {
    const {helper} = setUp();
    await (await helper._checkQuery(10 as PeerId, 'bot', 'q', true)).renderPromise;
    await settle(2);
    await (await helper._checkQuery(10 as PeerId, 'bot', 'qu', true)).renderPromise;
    await settle(4);
    expect(previews.disposed).toBe(2);
  });
});

describe('an inline result picked while dictating', () => {
  let InlineHelper: typeof import('@components/chat/inlineHelper').default;
  let AutocompleteHelperController: typeof import('@components/chat/autocompleteHelperController').default;
  beforeAll(async() => {
    stubBrowserGlobals();
    InlineHelper = (await import('@components/chat/inlineHelper')).default;
    AutocompleteHelperController = (await import('@components/chat/autocompleteHelperController')).default;
  }, 60_000);

  it.each([
    ['in Scheduled Messages: it is scheduled, and its query and reply leave the composer', false],
    ['in reply to a story: its query leaves the composer, the chat\'s draft stays', true]
  ])('%s', (_, keepsChatDraft) => {
    let turn = 1;
    let running = true;
    const input = {
      keepsChatDraft,
      messageInputField: {value: '@bot q'},
      isEphemeralComposerMode: () => false,
      getDictationTurn: () => turn,
      isDictationNewerThan: (sent: number) => sent !== undefined && sent !== turn,
      stopDictationForHandOff: vi.fn(() => {
        if(!running) return;
        running = false;
        ++turn;
      }),
      handOffForQuickSend: () => {
        input.stopDictationForHandOff();
        return true;
      },
      getReadyToSend: (send: () => void) => {
        input.stopDictationForHandOff();
        send();
        return true;
      },
      whenSendingConfirmed: (send: () => void) => send(),
      onMessageSent: vi.fn(),
      expectOwnDraftClears: vi.fn()
    };
    const sendInlineResult = vi.fn(() => {
      expect(input.expectOwnDraftClears).toHaveBeenCalledWith(1);
    });
    const appendTo = document.createElement('div');
    document.body.append(appendTo);
    const chat = {input, getMessageSendingParams: () => ({peerId: 10})};
    const helper = new InlineHelper(appendTo, new AutocompleteHelperController(), chat as any, {appInlineBotsManager: {sendInlineResult}} as any);
    const list = (helper as any).list = document.createElement('div');
    Object.assign(list.dataset, {peerId: '10', botId: '7'});
    const target = document.createElement('div');
    Object.assign(target.dataset, {queryId: '1', resultId: 'a'});

    (helper as any).onSelect(target);
    expect(sendInlineResult).toHaveBeenCalledWith(10, '7', expect.anything(), expect.objectContaining({clearDraft: !keepsChatDraft}));
    expect(input.onMessageSent).toHaveBeenCalledWith(true, true, false, turn, false);
    expect(input.isDictationNewerThan(input.onMessageSent.mock.lastCall![3])).toBe(false);
    expect(input.expectOwnDraftClears).toHaveBeenCalledOnce();
    document.body.replaceChildren();
  });

  it('while the dictation finishes (its last words coming), the result waits: nothing is stopped or sent', () => {
    const stopDictationForHandOff = vi.fn();
    const getReadyToSend = vi.fn();
    const input = {
      isEphemeralComposerMode: () => false,
      getDictationTurn: () => 1,
      stopDictationForHandOff,
      handOffForQuickSend: () => false,
      getReadyToSend
    };
    const sendInlineResult = vi.fn();
    const appendTo = document.createElement('div');
    document.body.append(appendTo);
    const chat = {input, getMessageSendingParams: () => ({peerId: 10})};
    const helper = new InlineHelper(appendTo, new AutocompleteHelperController(), chat as any, {appInlineBotsManager: {sendInlineResult}} as any);
    const list = (helper as any).list = document.createElement('div');
    Object.assign(list.dataset, {peerId: '10', botId: '7'});
    const target = document.createElement('div');
    Object.assign(target.dataset, {queryId: '1', resultId: 'a'});

    expect((helper as any).onSelect(target)).toBe(false);
    expect(stopDictationForHandOff).not.toHaveBeenCalled();
    expect(getReadyToSend).not.toHaveBeenCalled();
    expect(sendInlineResult).not.toHaveBeenCalled();
    document.body.replaceChildren();
  });
});

describe('the next pages of an inline bot\'s results', () => {
  let InlineHelper: typeof import('@components/chat/inlineHelper').default;
  let AutocompleteHelperController: typeof import('@components/chat/autocompleteHelperController').default;
  beforeAll(async() => {
    stubBrowserGlobals();
    InlineHelper = (await import('@components/chat/inlineHelper')).default;
    AutocompleteHelperController = (await import('@components/chat/autocompleteHelperController')).default;
  }, 60_000);

  afterEach(() => document.body.replaceChildren());

  const PEER_ID = 10 as PeerId;
  const makePage = (queryId: number, ids: string[], nextOffset?: string, more: object = {}) => ({
    query_id: queryId,
    pFlags: {},
    next_offset: nextOffset,
    results: ids.map((id) => ({
      _: 'botInlineResult',
      id,
      type: 'article',
      title: id,
      send_message: {_: 'botInlineMessageText', pFlags: {}, message: id}
    })),
    ...more
  });

  const setUp = (answer: (query: string, offset?: string) => any) => {
    const appendTo = document.createElement('div');
    document.body.append(appendTo);
    const getInlineResults = vi.fn(async(_peerId: PeerId, _botId: BotId, query: string, offset?: string) => answer(query, offset));
    const sendInlineResult = vi.fn();
    const input = {
      messageInputField: {value: '@bot q'},
      isEphemeralComposerMode: () => false,
      getDictationTurn: () => 1,
      isDictationNewerThan: () => false,
      handOffForQuickSend: () => true,
      getReadyToSend: (send: () => void) => {
        send();
        return true;
      },
      whenSendingConfirmed: (send: () => void) => send(),
      onMessageSent: vi.fn(),
      expectOwnDraftClears: vi.fn()
    };
    const controller = new AutocompleteHelperController();
    const helper = new InlineHelper(appendTo, controller, {input, getMessageSendingParams: () => ({})} as any, {
      appUsersManager: {resolveUsername: () => Promise.resolve({_: 'user', id: 7, pFlags: {bot: true}})},
      appInlineBotsManager: {getInlineResults, sendInlineResult}
    } as any);
    return {
      controller,
      helper,
      getInlineResults,
      sendInlineResult,
      type: async(query: string) => (await helper._checkQuery(PEER_ID, 'bot', query, true)).renderPromise,
      scrollToEnd: () => (helper as any).scrollable.onScrolledBottom?.(),
      getRows: () => Array.from(appendTo.querySelectorAll<HTMLElement>('.inline-helper-result')),
      getIds: () => Array.from(appendTo.querySelectorAll<HTMLElement>('.inline-helper-result')).map((row) => row.dataset.resultId),
      getSwitchButton: () => appendTo.querySelector('.btn-primary')
    };
  };

  it('come at the end of the list, and a result is sent with the query id of its own page', async() => {
    const {helper, type, scrollToEnd, getInlineResults, getIds, getRows, getSwitchButton, sendInlineResult} = setUp((_query, offset) => offset ?
      makePage(2, ['b'], '') :
      makePage(1, ['a'], '50', {switch_pm: {_: 'inlineBotSwitchPM', text: 'Open', start_param: 'x'}}));
    await type('q');
    const switchButton = getSwitchButton();
    expect(switchButton).toBeTruthy();

    scrollToEnd();
    scrollToEnd();
    expect(getInlineResults).toHaveBeenLastCalledWith(PEER_ID, 7, 'q', '50');
    expect(getInlineResults).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(getIds()).toEqual(['a', 'b']));
    expect(getSwitchButton()).toBe(switchButton);

    (helper as any).onSelect(getRows()[1]);
    expect(sendInlineResult).toHaveBeenLastCalledWith(PEER_ID, '7', '2_b', expect.anything());
    (helper as any).onSelect(getRows()[0]);
    expect(sendInlineResult).toHaveBeenLastCalledWith(PEER_ID, '7', '1_a', expect.anything());

    scrollToEnd();
    expect(getInlineResults).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['repeats its offset', makePage(2, ['b'], '50')],
    ['brings no results', makePage(2, [], '100')]
  ])('end with one that %s', async(_, lastPage) => {
    const {type, scrollToEnd, getInlineResults} = setUp((_query, offset) => offset ? lastPage : makePage(1, ['a'], '50'));
    await type('q');
    scrollToEnd();
    expect(getInlineResults).toHaveBeenCalledTimes(2);
    await pause(0);

    scrollToEnd();
    expect(getInlineResults).toHaveBeenCalledTimes(2);
  });

  it('are asked for again after a failure', async() => {
    const {type, scrollToEnd, getInlineResults} = setUp((_query, offset) => offset ?
      Promise.reject({type: 'BOT_RESPONSE_TIMEOUT'}) :
      makePage(1, ['a'], '50'));
    await type('q');
    scrollToEnd();
    await pause(0);
    scrollToEnd();
    expect(getInlineResults).toHaveBeenCalledTimes(3);
    expect(getInlineResults).toHaveBeenLastCalledWith(PEER_ID, 7, 'q', '50');
  });

  it('never land in the results of another query', async() => {
    const latePage = deferredPromise<any>();
    const {type, scrollToEnd, getInlineResults, getIds} = setUp((query, offset) => offset ?
      latePage :
      makePage(query === 'q' ? 1 : 3, [query], '50'));
    await type('q');
    scrollToEnd();
    expect(getInlineResults).toHaveBeenLastCalledWith(PEER_ID, 7, 'q', '50');

    await type('qu');
    latePage.resolve(makePage(2, ['late'], '100'));
    await pause(0);
    expect(getIds()).toEqual(['qu']);
  });

  it('come by themselves for a list shorter than the panel, after a long one was scrolled', async() => {
    const {helper, type, getInlineResults, getIds} = setUp((query, offset) => {
      if(query === 'q') return makePage(1, ['a']);
      return offset ? makePage(3, ['c']) : makePage(2, ['b'], '50');
    });
    await type('q');
    await pause(0); // a panel that shows goes to its top a task later
    const {scrollable} = helper as any;
    const sizes = {scrollHeight: 5000, clientHeight: 232, scrollTop: 4000};
    for(const key of Object.keys(sizes) as (keyof typeof sizes)[]) {
      Object.defineProperty(scrollable.container, key, {get: () => sizes[key], set: (value: number) => sizes[key] = value, configurable: true});
    }
    scrollable.container.dispatchEvent(new Event('scroll'));
    await vi.waitFor(() => expect(scrollable.lastScrollPosition).toBe(4000));

    sizes.scrollHeight = 100;
    await type('qu');
    await vi.waitFor(() => expect(getInlineResults).toHaveBeenLastCalledWith(PEER_ID, 7, 'qu', '50'));
    await vi.waitFor(() => expect(getIds()).toEqual(['b', 'c']));
  });

  it('show a GIF an earlier page had too', async() => {
    const gif = (id: string) => ({_: 'botInlineMediaResult', id, type: 'gif', document: {_: 'document', id: '5', type: 'gif'}, send_message: {_: 'botInlineMessageMediaAuto', pFlags: {}, message: ''}});
    const {type, scrollToEnd, getRows} = setUp((_query, offset) => offset ?
      makePage(2, [], undefined, {pFlags: {gallery: true}, results: [gif('b')]}) :
      makePage(1, [], '50', {pFlags: {gallery: true}, results: [gif('a')]}));
    await type('q');
    scrollToEnd();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));
    expect(getRows().map((row) => row.querySelectorAll('.gif').length)).toEqual([1, 1]);
  });

  it('are dropped once the list is hidden', async() => {
    const latePage = deferredPromise<any>();
    const {controller, type, scrollToEnd, getInlineResults, getIds} = setUp((_query, offset) => offset ? latePage : makePage(1, ['a'], '50'));
    await type('q');
    scrollToEnd();
    expect(getInlineResults).toHaveBeenCalledTimes(2);

    controller.hideOtherHelpers();
    latePage.resolve(makePage(2, ['late'], '100'));
    await pause(0);
    expect(getIds()).not.toContain('late');
    scrollToEnd();
    expect(getInlineResults).toHaveBeenCalledTimes(2);
  });
});

describe('an inline result picked in a chat that charges for messages', () => {
  let InlineHelper: typeof import('@components/chat/inlineHelper').default;
  let AutocompleteHelperController: typeof import('@components/chat/autocompleteHelperController').default;
  let PAYMENT_REJECTED: typeof import('@components/chat/paidMessagesInterceptor').PAYMENT_REJECTED;
  beforeAll(async() => {
    stubBrowserGlobals();
    InlineHelper = (await import('@components/chat/inlineHelper')).default;
    AutocompleteHelperController = (await import('@components/chat/autocompleteHelperController')).default;
    ({PAYMENT_REJECTED} = await import('@components/chat/paidMessagesInterceptor'));
  }, 60_000);

  afterEach(() => document.body.replaceChildren());

  const payment = {starsAmount: 50, canUndo: false};
  function pick(prepareStarsForPayment: (messageCount: number) => Promise<any>, type = ChatType.Chat, isSlow = false) {
    const input = {
      isEphemeralComposerMode: () => false,
      getDictationTurn: () => 1,
      isDictationNewerThan: () => false,
      handOffForQuickSend: () => true,
      getReadyToSend: (send: () => void) => (send(), false),
      whenSendingConfirmed: (send: () => void) => send(),
      prepareStarsForMessage: () => prepareStarsForPayment(1),
      showSlowModeTooltipIfNeeded: vi.fn(async() => isSlow),
      messageInputField: {value: '@bot q'},
      resetSendingFlags: vi.fn(),
      onMessageSent: vi.fn(),
      expectOwnDraftClears: vi.fn()
    };
    const sendInlineResult = vi.fn();
    const appendTo = document.createElement('div');
    document.body.append(appendTo);
    const chat = {input, type, peerId: 10, starsAmount: 50, getMessageSendingParams: () => ({peerId: 10})};
    const helper: any = new InlineHelper(appendTo, new AutocompleteHelperController(), chat as any, {appInlineBotsManager: {sendInlineResult}} as any);
    helper.list = document.createElement('div');
    Object.assign(helper.list.dataset, {peerId: '10', botId: '7'});
    const attach = helper.attach = vi.fn();
    const target = document.createElement('div');
    Object.assign(target.dataset, {queryId: '1', resultId: 'a'});
    helper.onSelect(target);
    return {chat, input, sendInlineResult, attach};
  }

  it('goes with the price agreed to, and only after the answer', async() => {
    let confirm!: (result: typeof payment) => void;
    const {sendInlineResult, input} = pick(() => new Promise((resolve) => confirm = resolve));
    await pause(0);
    expect(sendInlineResult).not.toHaveBeenCalled();

    confirm(payment);
    await pause(0);
    expect(sendInlineResult).toHaveBeenCalledExactlyOnceWith(10, '7', expect.anything(), expect.objectContaining({confirmedPaymentResult: payment}));
    expect(input.onMessageSent).toHaveBeenCalledOnce();
  });

  it('is not asked about among the scheduled messages, as a text is not', async() => {
    const prepareStarsForPayment = vi.fn(async() => payment);
    const {sendInlineResult} = pick(prepareStarsForPayment, ChatType.Scheduled);
    await pause(0);
    expect(prepareStarsForPayment).not.toHaveBeenCalled();
    expect(sendInlineResult).toHaveBeenCalledOnce();
  });

  it('is not sent when the price is declined: the query stays, and another result can be picked', async() => {
    const {input, sendInlineResult, attach} = pick(async() => PAYMENT_REJECTED);
    await pause(0);

    expect(sendInlineResult).not.toHaveBeenCalled();
    expect(input.onMessageSent).not.toHaveBeenCalled();
    expect(attach).toHaveBeenCalled();
  });

  it('is not asked about, nor sent, while slow mode makes the user wait', async() => {
    const prepareStarsForPayment = vi.fn(async() => payment);
    const {input, sendInlineResult} = pick(prepareStarsForPayment, ChatType.Chat, true);
    await pause(0);
    expect(input.showSlowModeTooltipIfNeeded).toHaveBeenCalledOnce();
    expect(prepareStarsForPayment).not.toHaveBeenCalled();
    expect(sendInlineResult).not.toHaveBeenCalled();
  });

  it('leaves what was typed while the price was asked about', async() => {
    const answer = deferredPromise<typeof payment>();
    const {input, sendInlineResult} = pick(() => answer);
    await pause(0);
    input.messageInputField.value = 'a new text';
    answer.resolve(payment);
    await pause(0);

    expect(sendInlineResult).toHaveBeenCalledExactlyOnceWith(10, '7', expect.anything(), expect.objectContaining({clearDraft: false}));
    expect(input.onMessageSent.mock.calls[0][0]).toBe(false);
  });

  it('leaves alone the field of the chat gone to while the price was asked about', async() => {
    let confirm!: (result: typeof payment) => void;
    const {chat, input, sendInlineResult} = pick(() => new Promise((resolve) => confirm = resolve));
    await pause(0);
    chat.peerId = 11;
    confirm?.(payment);
    await pause(0);

    expect(sendInlineResult).toHaveBeenCalledExactlyOnceWith(10, '7', expect.anything(), expect.objectContaining({clearDraft: false}));
    expect(input.onMessageSent).not.toHaveBeenCalled();
  });
});
