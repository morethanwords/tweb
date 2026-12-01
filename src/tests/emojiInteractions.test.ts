/*
 * The other side of a private chat taps a big animated emoji, and its taps come here as a typing action
 * (`sendMessageEmojiInteraction`): they play in this chat as clicks, and the other side is told the user watches
 * (`sendMessageEmojiInteractionSeen`). As tdesktop does (`ChatHelpers::EmojiInteractions`): only in a window that
 * has the user's attention, in order, one tap at least 200 ms after the one before and within two seconds of the
 * report; a tap on the emoji plays a full-screen effect, three at most at a time.
 */

import '@/tests/mocks/chatInputIntegrationUi';

const mocks = vi.hoisted(() => ({
  wrapStickerAnimation: vi.fn((_options: {onUnmount: () => void}) => ({animationDiv: document.createElement('div')}))
}));

vi.mock('@components/wrappers/stickerAnimation', () => ({
  default: mocks.wrapStickerAnimation,
  emojiAnimationContainer: document.createElement('div')
}));
// * jsdom lays nothing out: the message is in sight
vi.mock('@helpers/dom/getVisibleRect', () => ({default: () => ({rect: {}, overflow: {}})}));

import {AppImManager} from '@lib/appImManager';
import idleController from '@helpers/idleController';
import liteMode from '@helpers/liteMode';
import createDeferredCalls from '@/tests/helpers/deferredCalls';
import {getMiddleware} from '@helpers/middleware';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import '@helpers/peerIdPolyfill';

const PEER_ID = (777).toPeerId();
const MID = 41;
const DOC = {_: 'document', id: '1'};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(liteMode, 'isAvailable').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  idleController.isIdle = true;
});

describe('the full-screen effects of a big emoji', () => {
  function makeSticker() {
    const bubble = document.createElement('div');
    bubble.classList.add('bubble', 'emoji-big');
    const container = document.createElement('div');
    container.dataset.stickerEmoji = '❤';
    bubble.append(container);

    // * answered from the worker, in a later task
    const {calls, invokeApi: getAnimatedEmojiSticker} = createDeferredCalls();
    const managers = {appStickersManager: {getAnimatedEmojiSticker}};

    const appImManager = new AppImManager();
    Object.defineProperty(appImManager, 'chat', {value: {bubbles: {scrollable: {}}}});
    const middleware = getMiddleware().get();
    // * a replayed tap: an untrusted click
    const click = () => appImManager.onEmojiStickerClick({
      event: new Event('click'),
      container,
      managers: managers as any,
      peerId: PEER_ID,
      middleware
    });

    const answer = () => calls.splice(0, Infinity).forEach(({deferred}) => deferred.resolve(DOC));
    return {click, answer};
  }

  test('are three at most when the taps come before the first sticker is back', async() => {
    const {click, answer} = makeSticker();

    const clicks = Array.from({length: 50}, click);
    answer();
    await Promise.all(clicks);

    expect(mocks.wrapStickerAnimation).toHaveBeenCalledTimes(3);
  });

  test('play again once one of them is over', async() => {
    const {click, answer} = makeSticker();

    const clicks = Array.from({length: 4}, click);
    answer();
    await Promise.all(clicks);
    expect(mocks.wrapStickerAnimation).toHaveBeenCalledTimes(3);

    mocks.wrapStickerAnimation.mock.calls[0][0].onUnmount();
    const promise = click();
    answer();
    await promise;
    expect(mocks.wrapStickerAnimation).toHaveBeenCalledTimes(4);
  });
});

describe('the other side\'s taps', () => {
  function openChat() {
    const bubble = document.createElement('div');
    bubble.classList.add('bubble', 'emoji-big');
    const sticker = document.createElement('div');
    sticker.classList.add('media-sticker-wrapper');
    bubble.append(sticker);
    document.body.append(bubble);

    const played = vi.fn();
    sticker.addEventListener(CLICK_EVENT_NAME, played);

    const setTyping = vi.fn();
    const appImManager = new AppImManager();
    Object.defineProperty(appImManager, 'chat', {value: {
      peerId: PEER_ID,
      bubbles: {getBubble: () => bubble, scrollable: {container: document.body}}
    }});
    Object.defineProperty(appImManager, 'managers', {value: {appMessagesManager: {setTyping}}});

    const tap = (times: number[]) => appImManager.onPeerTypings({
      peerId: PEER_ID,
      typings: [{
        userId: PEER_ID.toUserId(),
        action: {
          _: 'sendMessageEmojiInteraction',
          emoticon: '❤',
          msg_id: MID,
          interaction: {_: 'dataJSON', data: JSON.stringify({v: 1, a: times.map((t) => ({i: 1, t}))})}
        }
      } as any]
    });

    return {tap, played, setTyping};
  }

  test('play here, and the other side is told the user watches', () => {
    vi.useFakeTimers();
    idleController.isIdle = false;
    const {tap, played, setTyping} = openChat();

    tap([0, 0.4, 0.9]);
    vi.advanceTimersByTime(1000);

    expect(played).toHaveBeenCalledTimes(3);
    expect(setTyping).toHaveBeenCalledExactlyOnceWith(PEER_ID, {_: 'sendMessageEmojiInteractionSeen', emoticon: '❤'});
  });

  test('neither play nor tell anything while the window does not have the user\'s attention', () => {
    vi.useFakeTimers();
    idleController.isIdle = true;
    const {tap, played, setTyping} = openChat();

    tap([0, 0.4, 0.9]);
    vi.advanceTimersByTime(1000);

    expect(played).not.toHaveBeenCalled();
    expect(setTyping).not.toHaveBeenCalled();
  });

  test('play one at least 200 ms after the one before, in order, within two seconds', () => {
    vi.useFakeTimers();
    idleController.isIdle = false;
    const {tap, played} = openChat();

    // * a thousand taps a millisecond apart over the first second, then some out of order and some far off
    tap([...Array.from({length: 1000}, (_, i) => i / 1000), 0.5, 3, 60]);
    vi.advanceTimersByTime(61_000);

    // * 0, 0.2, 0.4, 0.6, 0.8
    expect(played).toHaveBeenCalledTimes(5);
  });
});
