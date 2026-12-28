// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import getWebViewTgLink from '@helpers/getWebViewTgLink';
import canSharePreparedMessageTo from '@appManagers/utils/inlineBots/canSharePreparedMessageTo';
import AppAttachMenuBotsManager from '@appManagers/appAttachMenuBotsManager';
import TelegramWebView from '@components/telegramWebView';
import type {InputReplyTo} from '@layer';
import {makeReplyInputManager, replyInputPeer} from '@/tests/helpers/replyInput';

describe('getWebViewTgLink', () => {
  test('builds a t.me link from the path the frame sent', () => {
    expect(getWebViewTgLink('/durov')).toBe('https://t.me/durov');
    expect(getWebViewTgLink('/durov/123?comment=1')).toBe('https://t.me/durov/123?comment=1');
  });

  test('keeps a path that does not start with a slash inside t.me', () => {
    expect(new URL(getWebViewTgLink('.evil.com/x')).host).toBe('t.me');
    expect(new URL(getWebViewTgLink('@evil.com/x')).host).toBe('t.me');
    expect(new URL(getWebViewTgLink('//evil.com/x')).host).toBe('t.me');
  });

  test('survives an empty path', () => {
    expect(getWebViewTgLink('')).toBe('https://t.me/');
    expect(getWebViewTgLink(undefined as unknown as string)).toBe('https://t.me/');
  });
});

describe('canSharePreparedMessageTo', () => {
  const BOT_ID = 777 as BotId;
  const user = (id: number | BotId, bot?: boolean) => ({_: 'user', id, pFlags: bot ? {bot: true} : {}}) as any;

  it('offers people, and not bots, when only private chats are allowed', () => {
    const types = new Set<any>(['inlineQueryPeerTypePM']);
    expect(canSharePreparedMessageTo(user(1), BOT_ID, types)).toBe(true);
    expect(canSharePreparedMessageTo(user(2, true), BOT_ID, types)).toBe(false);
    expect(canSharePreparedMessageTo(user(BOT_ID, true), BOT_ID, types)).toBe(false);
  });

  it('offers other bots with BotPM and the preparing bot with SameBotPM only', () => {
    expect(canSharePreparedMessageTo(user(2, true), BOT_ID, new Set<any>(['inlineQueryPeerTypeBotPM']))).toBe(true);
    expect(canSharePreparedMessageTo(user(1), BOT_ID, new Set<any>(['inlineQueryPeerTypeBotPM']))).toBe(false);
    expect(canSharePreparedMessageTo(user(BOT_ID, true), BOT_ID, new Set<any>(['inlineQueryPeerTypeSameBotPM']))).toBe(true);
    expect(canSharePreparedMessageTo(user(2, true), BOT_ID, new Set<any>(['inlineQueryPeerTypeSameBotPM']))).toBe(false);
    expect(canSharePreparedMessageTo(user(BOT_ID, true), BOT_ID, new Set<any>(['inlineQueryPeerTypeBotPM']))).toBe(true);
  });

  it('keeps groups and channels as they were', () => {
    const group = {_: 'chat', pFlags: {}} as any;
    const megagroup = {_: 'channel', pFlags: {megagroup: true}} as any;
    const channel = {_: 'channel', pFlags: {broadcast: true}} as any;
    expect(canSharePreparedMessageTo(group, BOT_ID, new Set<any>(['inlineQueryPeerTypeChat']))).toBe(true);
    expect(canSharePreparedMessageTo(megagroup, BOT_ID, new Set<any>(['inlineQueryPeerTypeChat']))).toBe(true);
    expect(canSharePreparedMessageTo(channel, BOT_ID, new Set<any>(['inlineQueryPeerTypeBroadcast']))).toBe(true);
    expect(canSharePreparedMessageTo(channel, BOT_ID, new Set<any>(['inlineQueryPeerTypeChat']))).toBe(false);
    expect(canSharePreparedMessageTo(group, BOT_ID, new Set<any>(['inlineQueryPeerTypePM']))).toBe(false);
  });
});

describe('a mini app opened in a thread', () => {
  const PEER_ID = (777 as ChatId).toPeerId(true);
  const MY_ID = (42 as UserId).toPeerId(false);
  const BOT_ID = 7 as BotId;
  const TOPIC_ID = 50;

  function makeManager() {
    const invokeApiSingleProcess = vi.fn((_options: {method: string, params: {reply_to?: InputReplyTo}}) => Promise.resolve());
    const manager = Object.create(AppAttachMenuBotsManager.prototype) as AppAttachMenuBotsManager;
    Object.assign(manager as any, {
      appMessagesManager: makeReplyInputManager(MY_ID),
      appNotificationsManager: {isSilentPosting: () => false},
      appPeersManager: {getInputPeerById: () => replyInputPeer},
      appUsersManager: {getUserInput: () => ({_: 'inputUser', user_id: BOT_ID, access_hash: '1'})},
      apiManager: {invokeApiSingleProcess, getThemeParams: (): undefined => undefined}
    });

    const sentReplyTo = () => invokeApiSingleProcess.mock.calls[0][0].params.reply_to as InputReplyTo.inputReplyToMessage;
    return {manager, invokeApiSingleProcess, sentReplyTo};
  }

  it('asks for its web view in the topic it was opened in', async() => {
    const {manager, invokeApiSingleProcess, sentReplyTo} = makeManager();
    await manager.requestWebView({botId: BOT_ID, peerId: PEER_ID, threadId: TOPIC_ID});

    expect(invokeApiSingleProcess.mock.calls[0][0].method).toBe('messages.requestWebView');
    expect(sentReplyTo()).toMatchObject({_: 'inputReplyToMessage', reply_to_msg_id: TOPIC_ID, top_msg_id: TOPIC_ID});
  });

  it('keeps the web view alive in that topic', async() => {
    const {manager, invokeApiSingleProcess, sentReplyTo} = makeManager();
    await manager.prolongWebView({botId: BOT_ID, peerId: PEER_ID, threadId: TOPIC_ID, queryId: '1'});

    expect(invokeApiSingleProcess.mock.calls[0][0].method).toBe('messages.prolongWebView');
    expect(sentReplyTo()).toMatchObject({_: 'inputReplyToMessage', reply_to_msg_id: TOPIC_ID, top_msg_id: TOPIC_ID});
  });

  it('replies to the message it was asked to, in the topic', async() => {
    const {manager, sentReplyTo} = makeManager();
    await manager.requestWebView({botId: BOT_ID, peerId: PEER_ID, threadId: TOPIC_ID, replyToMsgId: 60});

    expect(sentReplyTo()).toMatchObject({_: 'inputReplyToMessage', reply_to_msg_id: 60, top_msg_id: TOPIC_ID});
  });

  it('outside a thread, replies to nothing', async() => {
    const {manager, sentReplyTo} = makeManager();
    await manager.requestWebView({botId: BOT_ID, peerId: PEER_ID});

    expect(sentReplyTo()).toBeUndefined();
  });

  it('in a saved dialog, replies to nothing', async() => {
    const {manager, sentReplyTo} = makeManager();
    await manager.requestWebView({botId: BOT_ID, peerId: MY_ID, threadId: MY_ID});

    expect(sentReplyTo()).toBeUndefined();
  });
});

describe('TelegramWebView origin binding', () => {
  const MINI_APP_ORIGIN = 'https://miniapp.example';
  const OTHER_ORIGIN = 'https://attacker.example';
  let webViews: TelegramWebView[];

  function createWebView(origin?: string) {
    const webView = new TelegramWebView({origin});
    document.body.append(webView.iframe);
    webView.onMount();
    return webView;
  }

  function postFromFrame(webView: TelegramWebView, origin: string) {
    window.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({eventType: 'web_app_ready', eventData: ''}),
      origin,
      source: webView.iframe.contentWindow
    }));
  }

  beforeEach(() => {
    webViews = [];
  });

  afterEach(() => {
    webViews.forEach((webView) => {
      webView.destroy();
      webView.iframe.remove();
    });
  });

  function track(webView: TelegramWebView) {
    webViews.push(webView);
    return webView;
  }

  test('dispatches an event that came from the origin the frame was opened at', () => {
    const webView = track(createWebView(MINI_APP_ORIGIN));
    const onReady = vi.fn();
    webView.addEventListener('web_app_ready', onReady);

    postFromFrame(webView, MINI_APP_ORIGIN);

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  test('ignores an event from another origin in the same frame', () => {
    const webView = track(createWebView(MINI_APP_ORIGIN));
    const onReady = vi.fn();
    webView.addEventListener('web_app_ready', onReady);

    postFromFrame(webView, OTHER_ORIGIN);

    expect(onReady).not.toHaveBeenCalled();
  });

  test('follows the origin the frame is moved to by the server', () => {
    const webView = track(createWebView(MINI_APP_ORIGIN));
    const onReady = vi.fn();
    webView.addEventListener('web_app_ready', onReady);
    webView.setOrigin(OTHER_ORIGIN);

    postFromFrame(webView, MINI_APP_ORIGIN);
    expect(onReady).not.toHaveBeenCalled();

    postFromFrame(webView, OTHER_ORIGIN);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  test('keeps accepting any origin when the frame is not bound to one', () => {
    const webView = track(createWebView());
    const onReady = vi.fn();
    webView.addEventListener('web_app_ready', onReady);

    postFromFrame(webView, OTHER_ORIGIN);

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  test('addresses outgoing events to the bound origin', () => {
    const webView = track(createWebView(MINI_APP_ORIGIN));
    const postMessage = vi.spyOn(webView.iframe.contentWindow!, 'postMessage');

    webView.dispatchWebViewEvent('popup_closed', {});

    expect(postMessage).toHaveBeenCalledWith(expect.any(String), MINI_APP_ORIGIN);
  });

  test('addresses outgoing events to any origin when the frame is not bound to one', () => {
    const webView = track(createWebView());
    const postMessage = vi.spyOn(webView.iframe.contentWindow!, 'postMessage');

    webView.dispatchWebViewEvent('popup_closed', {});

    expect(postMessage).toHaveBeenCalledWith(expect.any(String), '*');
  });

  test('an answer to a frame that is gone is dropped', () => {
    const webView = track(createWebView(MINI_APP_ORIGIN));
    webView.destroy();
    webView.iframe.remove();

    expect(() => webView.dispatchWebViewEvent('popup_closed', {button_id: 'ok'})).not.toThrow();
  });
});
