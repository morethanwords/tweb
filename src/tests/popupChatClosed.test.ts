// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';
import clearPopups from '@/tests/helpers/clearPopups';
import ListenerSetter from '@helpers/listenerSetter';
import simulateEvent from '@helpers/dom/dispatchEvent';
import {ChatType} from '@components/chat/chatType';
import {toastNew} from '@components/toast';

vi.mock('@components/toast', () => ({toastNew: vi.fn(), toast: vi.fn(), hideToast: vi.fn()}));

vi.mock('@components/wrappers/document', () => ({
  default: async() => {
    const audio = document.createElement('div');
    audio.classList.add('audio');
    return audio;
  }
}));
vi.mock('@components/wrappers/fakeAudioMessage', () => ({default: async() => ({}), allocateFakeAudioMid: () => 1}));
vi.mock('@appManagers/utils/docs/getAudioTitles', () => ({default: (): any => undefined}));
vi.mock('@appManagers/utils/docs/getDocumentInput', () => ({default: (doc: any) => doc}));
vi.mock('@components/selectorSearch', () => ({
  default: class {
    public gradient = document.createElement('div');
    public section = {container: document.createElement('div')};
    public input = document.createElement('input');
    public destroy() {}
  }
}));
vi.mock('@components/inputField', () => ({
  default: class {
    public container = document.createElement('div');
    public input = document.createElement('div');
    public value = 'text';
    public isValid() {return true;}
  }
}));
vi.mock('@components/chat/inputEditor/plainField', () => ({default: () => ({destroy: () => {}})}));
vi.mock('@helpers/dom/getRichValueWithCaret', () => ({default: () => ({value: 'text', entities: [] as any[]})}));

const PEER_ID = 5, REPLY_TO = 7;

let PopupElement: typeof import('@components/popups/indexTsx')['default'];
let destroyPopups: typeof import('@components/popups/indexTsx')['destroyPopups'];
let sendOther: ReturnType<typeof vi.fn>;

beforeAll(async() => {
  stubComponentGlobals();
  ({default: PopupElement, destroyPopups} = await import('@components/popups/indexTsx'));
  const {hotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
  Object.assign(hotReloadGuard, {onMediaCaptionClick: (): any => undefined});
  // * loaded here, not by the first test to open one: a test that timed out on it goes on under the next ones
  await import('@components/popups/musicSearch');
  await import('@components/popups/checklist');
}, 240_000);

beforeEach(async() => {
  sendOther = vi.fn();
  vi.mocked(toastNew).mockClear();
  const {default: rootScope} = await import('@lib/rootScope');
  PopupElement.MANAGERS = rootScope.managers = {
    apiManager: {getAppConfig: async() => ({})},
    appMessagesManager: {sendOther},
    appPeersManager: {getStarsAmount: async(): Promise<undefined> => undefined},
    appSavedMusicManager: {getSavedMusic: async() => ({documents: [{_: 'document', id: '7'}]})}
  } as any;
});

afterEach(async() => {
  await clearPopups(destroyPopups);
});

function makeChat() {
  const input = {
    helperType: 'reply',
    replyToMsgId: REPLY_TO as number | undefined,
    isEphemeralComposerMode: () => false,
    paidMessageInterceptor: {prepareStarsForPayment: async(): Promise<undefined> => undefined},
    clearHelper: vi.fn(),
    dropReply: vi.fn(),
    takeSendingParams: async(): Promise<object | undefined> => chat.getMessageSendingParams(),
    onMessageSent: vi.fn()
  };
  const chat = {
    peerId: PEER_ID,
    input: input as typeof input | undefined,
    getMessageSendingParams: (): {peerId: number, replyToMsgId?: number} => ({peerId: chat.peerId, replyToMsgId: chat.input?.replyToMsgId})
  };
  return {chat, input};
}

const popups: [string, string, (chat: any) => Promise<void>][] = [
  ['a track', '.audio', async(chat) => (await import('@components/popups/musicSearch')).default({chat})],
  ['a new checklist', '.popup-header .btn-primary:not([disabled])', async(chat) => (await import('@components/popups/checklist')).default({chat})]
];

// jsdom counts as a touch screen, where a press is both
const tap = (element: HTMLElement) => ['mousedown', 'click'].forEach((name) => simulateEvent(element, name));

describe.each(popups)('%s sent from its window', (_name, selector, open) => {
  const pressOnly = async(chat: any, before: () => void) => {
    await open(chat);
    const target = await vi.waitFor(() => {
      const element = document.querySelector<HTMLElement>(selector);
      expect(element).not.toBeNull();
      return element!;
    }, 5000);
    before();
    tap(target);
  };
  const press = async(chat: any, before: () => void) => {
    await pressOnly(chat, before);
    await vi.waitFor(() => expect(sendOther).toHaveBeenCalledOnce());
  };

  test.each<[string, (made: ReturnType<typeof makeChat>) => void]>([
    ['closed', ({chat}) => chat.input = undefined],
    ['gone to another peer', ({chat, input}) => {
      chat.peerId = 6;
      input.replyToMsgId = undefined;
    }]
  ])('goes to the chat it was opened from, the chat %s since', async(_how, leave) => {
    const made = makeChat();
    await press(made.chat, () => leave(made));
    expect(sendOther).toHaveBeenCalledWith(expect.objectContaining({peerId: PEER_ID, replyToMsgId: REPLY_TO}));
    expect(made.input.clearHelper).not.toHaveBeenCalled();
    expect(made.input.dropReply).not.toHaveBeenCalled();
    expect(made.input.onMessageSent).not.toHaveBeenCalled();
  });

  test('is not sent once its window is closed, the payment still being prepared', async() => {
    const {chat, input} = makeChat();
    const payment = deferred<object>(), prepared = {starsAmount: 10, canUndo: true, reservationId: 'held'};
    const prepareStarsForPayment = vi.fn(() => payment.promise), takeBackPayment = vi.fn();
    Object.assign(input.paidMessageInterceptor, {prepareStarsForPayment, takeBackPayment});
    await pressOnly(chat, () => {});
    await vi.waitFor(() => expect(prepareStarsForPayment).toHaveBeenCalledOnce());
    destroyPopups();
    payment.resolve(prepared);
    await pause(0);
    expect(sendOther).not.toHaveBeenCalled();
    // * the stars held for its Undo are let go
    expect(takeBackPayment).toHaveBeenCalledExactlyOnceWith(prepared, 1);
  });

  test('in the scheduled messages goes at the time picked for it, and stays while none is', async() => {
    const {chat, input} = makeChat();
    Object.assign(chat, {type: ChatType.Scheduled});
    const takeSendingParams = vi.fn(async(): Promise<object | undefined> => undefined);
    input.takeSendingParams = takeSendingParams;
    await pressOnly(chat, () => {});
    await vi.waitFor(() => expect(takeSendingParams).toHaveBeenCalledOnce());
    await pause(0);
    expect(sendOther).not.toHaveBeenCalled();
    expect(PopupElement.POPUPS[0].destroyed).toBe(false);

    takeSendingParams.mockResolvedValue({peerId: PEER_ID, scheduleDate: 1e10});
    tap(document.querySelector<HTMLElement>(selector)!);
    await vi.waitFor(() => expect(sendOther).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({scheduleDate: 1e10})));
  });

  test('is not posted at once when the scheduled messages it was opened from are closed', async() => {
    const {chat} = makeChat();
    await pressOnly(Object.assign(chat, {type: ChatType.Scheduled}), () => chat.input = undefined);
    await vi.waitFor(() => expect(toastNew).toHaveBeenCalledOnce());
    expect(sendOther).not.toHaveBeenCalled();
  });

  test.each([
    ['the chat went to it', 8],
    ['the chat went to another one', 9]
  ])('goes to the topic created meanwhile, %s', async(_how, shownThreadId) => {
    const {default: rootScope} = await import('@lib/rootScope');
    const {chat} = makeChat();
    const listenerSetter = new ListenerSetter();
    const tempId = 1.0001;
    Object.assign(chat, {
      threadId: tempId,
      bubbles: {listenerSetter},
      getMessageSendingParams: () => ({peerId: chat.peerId, threadId: (chat as any).threadId})
    });
    await press(chat, () => {
      rootScope.dispatchEventSingle('botforum_pending_topic_created', {peerId: PEER_ID as PeerId, tempId, newId: 8});
      Object.assign(chat, {threadId: shownThreadId});
    });
    expect(sendOther).toHaveBeenCalledWith(expect.objectContaining({threadId: 8}));
    listenerSetter.removeAll();
  });

  test('goes as an open chat has it by then, and the field is tidied', async() => {
    const {chat, input} = makeChat();
    await press(chat, () => input.replyToMsgId = undefined);
    expect(sendOther).toHaveBeenCalledWith(expect.objectContaining({peerId: PEER_ID, replyToMsgId: undefined}));
    await vi.waitFor(() => expect(input.onMessageSent).toHaveBeenCalledOnce());
  });
});
