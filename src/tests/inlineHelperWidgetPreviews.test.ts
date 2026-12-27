// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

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
  }, 60_000);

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

  const settle = async(mounted: number) => {
    for(let i = 0; i < 200 && previews.mounted < mounted; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  };

  afterEach(() => {
    previews.mounted = previews.disposed = 0;
    document.body.replaceChildren();
  });

  it('go as another helper\'s suggestions take its place', async() => {
    const {controller, helper, other} = setUp();
    const {renderPromise} = await helper._checkQuery(10 as PeerId, 'bot', 'q', true);
    await renderPromise;
    await settle(2);
    expect(previews.mounted).toBe(2);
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
    expect(previews.mounted).toBe(4);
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
    Object.assign(list.dataset, {peerId: '10', botId: '7', queryId: '1'});
    const target = document.createElement('div');
    target.dataset.resultId = 'a';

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
    Object.assign(list.dataset, {peerId: '10', botId: '7', queryId: '1'});
    const target = document.createElement('div');
    target.dataset.resultId = 'a';

    expect((helper as any).onSelect(target)).toBe(false);
    expect(stopDictationForHandOff).not.toHaveBeenCalled();
    expect(getReadyToSend).not.toHaveBeenCalled();
    expect(sendInlineResult).not.toHaveBeenCalled();
    document.body.replaceChildren();
  });
});
