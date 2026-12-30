// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/workersAndSidebars';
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
let ChatInput: typeof import('@components/chat/input')['default'];
let sendOther: ReturnType<typeof vi.fn>;

beforeAll(async() => {
  stubComponentGlobals();
  ({default: PopupElement, destroyPopups} = await import('@components/popups/indexTsx'));
  const {hotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
  Object.assign(hotReloadGuard, {onMediaCaptionClick: (): any => undefined});
  // * loaded here, not by the first test to open one: a test that timed out on it goes on under the next ones
  await import('@components/popups/musicSearch');
  await import('@components/popups/checklist');
  ({default: ChatInput} = await import('@components/chat/input'));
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

async function sendTrack(helperType?: string, replyToMsgId?: number) {
  const {default: showMusicSearchPopup} = await import('@components/popups/musicSearch');
  const {chat, input} = makeChat();
  const container = document.createElement('div');
  container.classList.add('is-helper-active');
  Object.assign(chat, {container, type: ChatType.Chat});
  const forward = helperType === 'forward';
  const messageInput = document.createElement('div');
  messageInput.textContent = forward ? 'Listen to this too' : 'https://telegram.org/';
  const forwardMessages = vi.fn(async() => {});
  const composer = chat.input = Object.assign(Object.create(ChatInput.prototype), {
    chat, messageInput, replyToMsgId, helperType,
    managers: {
      appMessagesManager: {readAllHistory: vi.fn(), forwardMessages},
      apiManager: {getConfig: async() => ({message_length_max: 4096})}
    },
    getMiddleware: () => () => true,
    isDroppingCaptions: () => false,
    paidMessageInterceptor: input.paidMessageInterceptor,
    forwarding: forward ? {42: [17, 18]} : undefined,
    willSendWebPage: forward ? undefined : {_: 'webPage', url: messageInput.textContent},
    inputState: {set: vi.fn()}, btnSuggestPost: document.createElement('button'),
    updateEphemeralComposer: vi.fn(), updateKeyboardPlaceholder: vi.fn(), center: vi.fn(),
    setCurrentHover: vi.fn(), saveDraftDebounced: vi.fn(), notifyChatInputHeight: vi.fn(),
    setMessageInputExpanded: vi.fn(), updateSendBtn: vi.fn()
  });
  showMusicSearchPopup({chat: composer.chat});
  const audio = await vi.waitUntil(() => document.querySelector<HTMLElement>('.audio'));
  tap(audio);
  await vi.waitFor(() => expect(sendOther).toHaveBeenCalledOnce());
  return {chat, composer, container, forwardMessages, messageInput};
}

test.each([
  ['link', undefined, undefined],
  ['reply then link', 'reply', REPLY_TO],
  ['link then reply', undefined, REPLY_TO]
] as const)('sending a track keeps the draft controls for %s', async(_, helperType, replyToMsgId) => {
  const {composer, container, messageInput, forwardMessages} = await sendTrack(helperType, replyToMsgId);
  expect(sendOther.mock.calls[0][0]).toMatchObject({replyToMsgId, inputMedia: {_: 'inputMediaDocument'}});
  expect(composer.getReplyTo()).toBeUndefined();
  expect(forwardMessages).not.toHaveBeenCalled();
  expect(composer.willSendWebPage.url).toBe(messageInput.textContent);
  expect(container.classList.contains('is-helper-active')).toBe(true);
});

test.each(['sent', 'refused'])('forwarding is finished once the track request is %s', async(result) => {
  const track = deferred();
  sendOther.mockReturnValue(track.promise);
  const {composer, forwardMessages, messageInput} = await sendTrack('forward');
  expect(forwardMessages).not.toHaveBeenCalled();
  expect(composer.forwarding).toEqual({42: [17, 18]});
  if(result === 'sent') track.resolve();
  else track.reject(new Error('AUDIO_SEND_FORBIDDEN'));
  await vi.waitFor(() => expect(forwardMessages).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    fromPeerId: 42, mids: [17, 18], peerId: PEER_ID
  })));
  expect(composer.forwarding).toBeUndefined();
  expect(messageInput.textContent).toBe('Listen to this too');
});

test.each(['cancel', 'change chat'])('a late music response skips the forward after %s', async(action) => {
  const track = deferred();
  sendOther.mockReturnValue(track.promise);
  const {chat, composer, forwardMessages} = await sendTrack('forward');
  if(action === 'cancel') composer.clearHelper();
  else chat.peerId++;
  track.resolve();
  await pause(0);
  expect(forwardMessages).not.toHaveBeenCalled();
});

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
