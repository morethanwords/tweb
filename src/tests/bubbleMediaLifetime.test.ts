// @vitest-environment ./src/tests/domEnv.ts
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeMessageBubble, makeRenderMessageHarness} from '@/tests/helpers/chatBubbles';
import {getMiddleware, type Middleware, type MiddlewareHelper} from '@helpers/middleware';
import {ChatType} from '@components/chat/chatType';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {onCleanup} from 'solid-js';
import '@helpers/peerIdPolyfill';
import type {Message, MessageMedia} from '@layer';

vi.mock('@components/wrappers/photo', () => ({default: vi.fn(async() => ({}))}));
vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => ''}));
vi.mock('@components/generateTitleIcons', () => ({default: async() => ({elements: [] as HTMLElement[]})}));

import wrapPhoto from '@components/wrappers/photo';
import wrapAlbum from '@components/wrappers/album';
import {wrapTopicIcon} from '@components/wrappers/messageActionTextNewUnsafe';
import {UnknownUserBubble} from '@components/chat/bubbles/unknownUser';

const PEER_ID = -100 as PeerId;

let ChatBubbles: typeof import('@components/chat/bubbles').default;
let BubbleGroups: typeof import('@components/chat/bubbleGroups').default;
let screen: MiddlewareHelper, bubbleHelper: MiddlewareHelper, bubble: HTMLElement;

beforeAll(async() => {
  registerHotReloadGuard({});
  ({bubbles: {default: ChatBubbles}, BubbleGroups} = await loadChatBubbles());
  (await import('@stores/appState')).setAppStateSilent('appConfig', {} as any);
  await (await import('@lib/langPack')).default.getCacheLangPackAndApply();
}, LOAD_CHAT_BUBBLES_TIMEOUT);

beforeEach(() => {
  vi.clearAllMocks();
  screen = getMiddleware();
  bubbleHelper = getMiddleware();
  bubble = makeMessageBubble(PEER_ID, 1);
  bubble.middlewareHelper = bubbleHelper;
});

function makeHarness(fields: Record<string, any> = {}, chatFields: Record<string, any> = {}) {
  return makeRenderMessageHarness(ChatBubbles, {
    type: ChatType.Chat,
    peerId: PEER_ID,
    autoDownload: {},
    isOurMessage: () => false,
    isOutMessage: () => false,
    isForwardOfForward: () => false,
    canSend: () => false,
    canChooseTheme: () => false,
    fullPeer: (): undefined => undefined,
    getPostAuthor: (): undefined => undefined,
    getMessageByPeer: (): undefined => undefined,
    getMessage: (): undefined => undefined,
    appImManager: {customEmojiSize: undefined},
    ...chatFields
  }, {
    getMiddleware: () => screen.get(),
    onSolidMessageBodyLayout: () => {},
    setExtendedMediaMessagesPollInterval: () => {},
    ...fields
  });
}

function renderMedia(media: MessageMedia) {
  return makeHarness().renderMessage({
    message: {
      _: 'message',
      mid: 1,
      id: 1,
      peerId: PEER_ID,
      fromId: PEER_ID,
      date: 0,
      pFlags: {},
      message: '',
      media
    } as any as Message.message,
    bubble,
    middleware: bubbleHelper.get()
  });
}

/** The bubble goes while the chat stays open: scrolled out of the slice, deleted or drawn anew */
function expectToEndWithBubble(middleware: Middleware) {
  expect(middleware()).toBe(true);
  bubbleHelper.destroy();
  expect(middleware()).toBe(false);
}

describe('what a bubble holds is released with the bubble, not with the chat', () => {
  test('its photo', async() => {
    await renderMedia({_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photo', id: 1, sizes: []}} as any);

    expect(wrapPhoto).toHaveBeenCalledTimes(1);
    expectToEndWithBubble(vi.mocked(wrapPhoto).mock.calls[0][0].middleware!);
  });

  test('its paid album', async() => {
    const preview = {_: 'messageExtendedMediaPreview', pFlags: {}, w: 100, h: 100};
    await renderMedia({_: 'messageMediaPaidMedia', stars_amount: 5, extended_media: [preview, {...preview}]} as any);

    expect(wrapAlbum).toHaveBeenCalledTimes(1);
    expectToEndWithBubble(vi.mocked(wrapAlbum).mock.calls[0][0].middleware);
  });

  test('the icon of the topic in the placeholder of an empty one, and only its own', async() => {
    vi.mocked(wrapTopicIcon).mockImplementation(async() => document.createElement('span') as any);
    const harness = makeHarness({
      managers: {dialogsStorage: {getForumTopic: async() => ({_: 'forumTopic', id: 7})}}
    }, {threadId: 7});
    const renderPlaceholder = () => harness.renderEmptyPlaceholder('topic', bubble, {}, []);

    await renderPlaceholder();
    expect(harness.placeholderTopicIconContainer).toBeInstanceOf(HTMLElement);
    expectToEndWithBubble(vi.mocked(wrapTopicIcon).mock.calls[0][0].middleware!);
    expect(harness.placeholderTopicIconContainer).toBeUndefined();

    const previousHelper = bubble.middlewareHelper = getMiddleware();
    await renderPlaceholder();
    bubble = makeMessageBubble(PEER_ID, 2);
    bubble.middlewareHelper = getMiddleware();
    await renderPlaceholder();
    const container = harness.placeholderTopicIconContainer;
    previousHelper.destroy();
    expect(harness.placeholderTopicIconContainer).toBe(container);
  });

  test.each([2, 0])('saving a contact removes the unknown user card in a chat with %i messages', async(count) => {
    const onRemoved = vi.fn();
    vi.mocked(UnknownUserBubble).mockImplementation((() => {
      onCleanup(onRemoved);
    }) as any);
    const content = document.createElement('div');
    content.classList.add('bubble-content');
    bubble.append(content);
    const peerId = 5 as PeerId;
    const chatInner = document.createElement('div');
    const harness = makeHarness({
      peerSettings: {_: 'peerSettings', pFlags: {add_contact: true, report_spam: true}, phone_country: 'FR', registration_month: '01.2025'},
      managers: {
        appUsersManager: {getUser: async() => ({_: 'user', pFlags: {}})},
        appProfileManager: {getCachedFullUser: async() => ({_: 'userFull'})}
      },
      chatInner,
      scrollable: {container: chatInner, loadedAll: {top: true, bottom: true}},
      batchProcessor: {},
      bubbles: {},
      bubblesToReplace: new Map(),
      getRenderedLength: () => count,
      processLocalMessageRender: vi.fn(),
      generateLocalFirstMessage: async() => ({}),
      safeRenderMessage: ({processResult}: any) => processResult(Promise.resolve({bubble}))
    }, {peerId, getHistoryStorage: () => ({count})});
    harness.bubbleGroups = new BubbleGroups(harness.chat);

    await harness.renderUnknownUserPlaceholder();
    expect(UnknownUserBubble).toHaveBeenCalledTimes(1);
    expect(chatInner.contains(bubble)).toBe(true);
    expect(onRemoved).not.toHaveBeenCalled();

    harness.setPeerSettings(peerId, {_: 'peerSettings', pFlags: {}});
    expect(chatInner.contains(bubble)).toBe(false);
    expect(onRemoved).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(harness.processLocalMessageRender).toHaveBeenCalledTimes(count ? 0 : 1);
  });
});
