/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

// * a chat's private comment that stays half in sight a whole second, in a tab that is seen, gets opening it ready
// * (chatCard/commentSight): one observer for every comment, a sliver or a hidden tab counting for nothing

import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {resetDocumentVisibility, setDocumentVisibility} from '@/tests/helpers/documentVisibility';
import createTimerWindow from '@/tests/helpers/timerWindow';
import fakeAppWindowObservers from '@/tests/helpers/fakeAppWindowObservers';

vi.mock('@helpers/dom/createAppWindowIntersectionObserver', () => ({
  default: (...args: Parameters<typeof fakes.create>) => fakes.create(...args)
}));
const fakes = fakeAppWindowObservers();
const {observers, live} = fakes;

const prepare = vi.hoisted(() => vi.fn());
vi.mock('@components/wallet/transferComment', () => ({prepareTransferCommentInSight: prepare}));

const SIGHT = 1000;

const setVisibility = (state: DocumentVisibilityState) => setDocumentVisibility(state, true);

describe('watchCommentSight', () => {
  let watchCommentSight: typeof import('@components/wallet/chatCard/commentSight').default;
  const stops: (() => void)[] = [];
  const watch = (element: Element) => stops.push(watchCommentSight(element));
  const see = (target: Element, intersectionRatio: number) => live()[0].callback([{target, intersectionRatio}]);
  type FakeChat = {bubbles: {chatInner: HTMLElement}};
  /** the app's chats as far as the sighting looks at them: the one shown, and its changes */
  const fakeAppImManager = async(chat: FakeChat) => {
    const {default: EventListenerBase} = await import('@helpers/eventListenerBase');
    return Object.assign(new EventListenerBase<{chat_changing: (details: {to: FakeChat}) => void}>(), {chat});
  };

  beforeEach(async() => {
    vi.resetModules();
    prepare.mockClear();
    observers.length = 0;
    ({default: watchCommentSight} = await import('@components/wallet/chatCard/commentSight'));
    vi.useFakeTimers();
    setVisibility('visible');
  });

  afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
    resetDocumentVisibility();
  });

  test('one observer watches every comment, and the first one half in sight a second gets it ready, once', () => {
    const [a, b] = [document.createElement('div'), document.createElement('div')];
    watch(a);
    watch(b);
    expect(observers).toHaveLength(1);

    see(a, .6);
    vi.advanceTimersByTime(SIGHT - 1);
    expect(prepare).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(live()).toHaveLength(0);

    vi.advanceTimersByTime(SIGHT * 5);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  test('a sliver at the edge counts for nothing, and going below half stops the count', () => {
    const element = document.createElement('div');
    watch(element);
    see(element, .2);
    vi.advanceTimersByTime(SIGHT * 2);
    expect(prepare).not.toHaveBeenCalled();

    see(element, .6);
    vi.advanceTimersByTime(SIGHT / 2);
    see(element, .4);
    vi.advanceTimersByTime(SIGHT * 2);
    expect(prepare).not.toHaveBeenCalled();
  });

  test('a hidden tab stops the count, and a whole second starts anew once it is seen', () => {
    const element = document.createElement('div');
    watch(element);
    see(element, 1);
    vi.advanceTimersByTime(SIGHT / 2);
    setVisibility('hidden');
    vi.advanceTimersByTime(SIGHT * 10);
    expect(prepare).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    setVisibility('visible');
    vi.advanceTimersByTime(SIGHT - 1);
    expect(prepare).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  test('something over the chat (the media viewer, a popup) stops the count, and a whole second starts anew once it goes', async() => {
    // * the one the module just imported has
    const {default: overlayCounter} = await import('@helpers/overlayCounter');
    const element = document.createElement('div');
    watch(element);
    see(element, 1);
    vi.advanceTimersByTime(SIGHT / 2);
    overlayCounter.isOverlayActive = true;
    try {
      vi.advanceTimersByTime(SIGHT * 10);
      expect(prepare).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      overlayCounter.isOverlayActive = false;
    }

    vi.advanceTimersByTime(SIGHT - 1);
    expect(prepare).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  test('the app moving to another window drops the count: what the observer made there says what is in sight', async() => {
    const {setAppWindow} = await import('@helpers/appWindow');
    const element = document.createElement('div');
    watch(element);
    see(element, 1);
    vi.advanceTimersByTime(SIGHT / 2);
    try {
      setAppWindow({document} as Window);
      setAppWindow(window);
      vi.advanceTimersByTime(SIGHT * 2);
      expect(prepare).not.toHaveBeenCalled();

      see(element, 1);
      vi.advanceTimersByTime(SIGHT);
      expect(prepare).toHaveBeenCalledTimes(1);
    } finally {
      setAppWindow(window);
    }
  });

  test('a card of a chat being left (still in sight as it slides out) gets nothing ready', async() => {
    const {hotReloadGuard, registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
    const before = hotReloadGuard.appImManager;
    const [shown, left] = [document.createElement('div'), document.createElement('div')];
    const element = document.createElement('div');
    left.append(element);
    registerHotReloadGuard({appImManager: await fakeAppImManager({bubbles: {chatInner: shown}}) as any});
    try {
      watch(element);
      see(element, 1);
      vi.advanceTimersByTime(SIGHT * 2);
      expect(prepare).not.toHaveBeenCalled();
    } finally {
      registerHotReloadGuard({appImManager: before});
    }
  });

  test('time in another chat counts for nothing: back in its chat, a whole second starts anew', async() => {
    const {hotReloadGuard, registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
    const before = hotReloadGuard.appImManager;
    const [inner, other] = [document.createElement('div'), document.createElement('div')];
    const element = document.createElement('div');
    inner.append(element);
    const [its, another]: FakeChat[] = [{bubbles: {chatInner: inner}}, {bubbles: {chatInner: other}}];
    const appImManager = await fakeAppImManager(its);
    const switchTo = (to: FakeChat) => {
      appImManager.chat = to;
      appImManager.dispatchEvent('chat_changing', {to});
    };
    registerHotReloadGuard({appImManager: appImManager as any});
    try {
      watch(element);
      see(element, 1);
      vi.advanceTimersByTime(SIGHT / 2);
      // * the card stays intersecting all along (a crossfade), the chat shown is another one
      switchTo(another);
      vi.advanceTimersByTime(SIGHT / 4);
      switchTo(its);
      vi.advanceTimersByTime(SIGHT - 1);
      expect(prepare).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(prepare).toHaveBeenCalledTimes(1);
    } finally {
      registerHotReloadGuard({appImManager: before});
    }
  });

  test('its timer runs on the window the app is in: Document PiP has timers of its own', async() => {
    const {setAppWindow} = await import('@helpers/appWindow');
    const {win, timers} = createTimerWindow(document);
    const element = document.createElement('div');
    watch(element);
    try {
      setAppWindow(win);
      see(element, 1);
      vi.advanceTimersByTime(SIGHT * 2);
      expect(prepare).not.toHaveBeenCalled();

      timers[0]();
      expect(prepare).toHaveBeenCalledTimes(1);
    } finally {
      setAppWindow(window);
    }
  });

  test('a comment let go of says nothing, even with an answer for it still on its way; the last one takes the observer', () => {
    const element = document.createElement('div');
    watch(element);
    const observer = live()[0];
    stops.pop()();
    expect(observer.disconnected).toBe(true);

    observer.callback([{target: element, intersectionRatio: 1}]);
    vi.advanceTimersByTime(SIGHT * 2);
    expect(prepare).not.toHaveBeenCalled();
  });
});
