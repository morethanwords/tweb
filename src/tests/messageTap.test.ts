import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import attachMessageTap from '@components/chat/messageTap';
import ListenerSetter from '@helpers/listenerSetter';

describe('mobile message taps', () => {
  let element: HTMLElement;
  let bubble: HTMLElement;
  let listeners: ListenerSetter;
  let onTap: ReturnType<typeof vi.fn<(event: MouseEvent) => void>>;
  let onDoubleTap: ReturnType<typeof vi.fn<(bubble: HTMLElement) => void>>;
  let onPress: ReturnType<typeof vi.fn<(bubble: HTMLElement) => void>>;
  let isSelecting: boolean;
  let canDoubleTap: boolean;

  beforeEach(() => {
    vi.useFakeTimers();
    element = document.createElement('div');
    bubble = document.createElement('div');
    bubble.className = 'bubble';
    element.append(bubble);
    document.body.append(element);
    listeners = new ListenerSetter();
    onTap = vi.fn();
    onDoubleTap = vi.fn();
    onPress = vi.fn();
    isSelecting = false;
    canDoubleTap = true;
    attachMessageTap({
      element,
      listenerSetter: listeners,
      getBubble: (event) => !isSelecting ? (event.target as HTMLElement).closest('.bubble') : undefined,
      canDoubleTap: () => canDoubleTap,
      onPress,
      onTap,
      onDoubleTap
    });
  });

  afterEach(() => {
    listeners.removeAll();
    element.remove();
    vi.useRealTimers();
  });

  function tap(target = bubble, x = 20) {
    const mousedown = new MouseEvent('mousedown', {bubbles: true, cancelable: true});
    target.dispatchEvent(mousedown);
    target.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1, clientX: x}));
    return mousedown;
  }

  it('waits for a second tap before opening the menu', () => {
    tap();
    expect(onTap).not.toHaveBeenCalled();
    vi.advanceTimersByTime(299);
    expect(onTap).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onTap).toHaveBeenCalledOnce();
    expect(onDoubleTap).not.toHaveBeenCalled();
  });

  it('opens the menu as soon as the click is through where a second tap could do nothing', () => {
    canDoubleTap = false;
    tap();
    expect(onTap).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(onTap).toHaveBeenCalledOnce();
    tap();
    vi.runAllTimers();
    expect(onDoubleTap).not.toHaveBeenCalled();
  });

  it('reacts once to two nearby taps on the same message, without a menu', () => {
    tap();
    vi.advanceTimersByTime(100);
    tap();
    vi.runAllTimers();
    expect(onDoubleTap).toHaveBeenCalledExactlyOnceWith(bubble);
    expect(onTap).not.toHaveBeenCalled();
  });

  it('holds the press of a tap on a message, as the menu always did, and leaves the others alone', () => {
    expect(tap().defaultPrevented).toBe(true);
    isSelecting = true;
    expect(tap().defaultPrevented).toBe(false);
  });

  function pointerdown(pointerType: string, target: HTMLElement = bubble) {
    const event = new MouseEvent('pointerdown', {bubbles: true, button: 0});
    Object.defineProperties(event, {isPrimary: {value: true}, pointerType: {value: pointerType}});
    target.dispatchEvent(event);
  }

  it('tells which message a press begins on', () => {
    pointerdown('touch');
    expect(onPress).toHaveBeenCalledExactlyOnceWith(bubble);
  });

  // * a touch screen's laptop: its mouse's double click is the chat's (a reply), never a quick reaction
  it('opens the menu at once on a mouse click, and a double click is no double tap', () => {
    pointerdown('mouse');
    tap();
    vi.advanceTimersByTime(0);
    expect(onTap).toHaveBeenCalledOnce();
    pointerdown('mouse');
    tap();
    vi.runAllTimers();
    expect(onDoubleTap).not.toHaveBeenCalled();
    expect(onTap).toHaveBeenCalledTimes(2);
    expect(onPress).not.toHaveBeenCalled();

    // * and a finger after it waits for its second tap again
    pointerdown('touch');
    tap();
    pointerdown('touch');
    tap();
    vi.runAllTimers();
    expect(onDoubleTap).toHaveBeenCalledExactlyOnceWith(bubble);
  });

  // * a touch screen's laptop makes a double click of a double tap too: the chat's double click replies
  it('keeps the double click of a double tap from the chat, and leaves a mouse\'s to it', () => {
    const reply = vi.fn();
    element.addEventListener('dblclick', reply);
    const dblclick = () => bubble.dispatchEvent(new MouseEvent('dblclick', {bubbles: true, cancelable: true, detail: 2}));
    tap();
    tap();
    dblclick();
    expect(onDoubleTap).toHaveBeenCalledOnce();
    expect(reply).not.toHaveBeenCalled();

    pointerdown('mouse');
    tap();
    pointerdown('mouse');
    tap();
    dblclick();
    vi.runAllTimers();
    expect(reply).toHaveBeenCalledOnce();
    expect(onDoubleTap).toHaveBeenCalledOnce();
  });

  it('lets the spoiler consume its reveal before the menu handler', () => {
    const spoiler = document.createElement('span');
    bubble.append(spoiler);
    const reveal = vi.fn((event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    });
    bubble.addEventListener('click', reveal, true);
    tap(spoiler);
    vi.runAllTimers();
    expect(reveal).toHaveBeenCalledOnce();
    expect(onTap).not.toHaveBeenCalled();
    expect(onDoubleTap).not.toHaveBeenCalled();
  });

  it('leaves a press to what took it under the target (a quote that folds), without counting it', () => {
    const quote = document.createElement('blockquote');
    bubble.append(quote);
    quote.addEventListener('mousedown', (event) => event.stopPropagation(), {once: true});
    tap(quote);
    vi.runAllTimers();
    expect(onTap).not.toHaveBeenCalled();

    tap(quote);
    vi.runAllTimers();
    expect(onDoubleTap).not.toHaveBeenCalled();
    expect(onTap).toHaveBeenCalledOnce();
  });

  it('leaves a click to a handler of the document that cancels it after the message had it', () => {
    for(const delayed of [true, false]) {
      canDoubleTap = delayed;
      const component = vi.fn((event: Event) => event.preventDefault());
      document.addEventListener('click', component, {once: true});
      tap();
      vi.runAllTimers();
      expect(component).toHaveBeenCalledOnce();
    }

    expect(onTap).not.toHaveBeenCalled();
  });

  it('does not combine taps on different messages or far apart', () => {
    const other = bubble.cloneNode() as HTMLElement;
    element.append(other);
    tap();
    tap(other);
    tap(other, 100);
    vi.runAllTimers();
    expect(onDoubleTap).not.toHaveBeenCalled();
    expect(onTap).toHaveBeenCalledOnce();
  });

  it('does not combine taps outside the double-tap interval', () => {
    tap();
    vi.advanceTimersByTime(301);
    tap();
    vi.runAllTimers();
    expect(onDoubleTap).not.toHaveBeenCalled();
    expect(onTap).toHaveBeenCalledTimes(2);
  });

  it('ignores clicks outside a message and prevented clicks', () => {
    tap(element);
    bubble.addEventListener('click', (event) => event.preventDefault());
    tap();
    vi.runAllTimers();
    expect(onTap).not.toHaveBeenCalled();
    expect(onDoubleTap).not.toHaveBeenCalled();
  });

  it('ignores a click with no press before it', () => {
    bubble.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1}));
    vi.runAllTimers();
    expect(onTap).not.toHaveBeenCalled();
  });

  it('cancels a pending menu on a press elsewhere, not on the second tap', () => {
    tap();
    pointerdown('touch', document.body);
    vi.runAllTimers();
    expect(onTap).not.toHaveBeenCalled();

    tap();
    pointerdown('touch');
    tap();
    vi.runAllTimers();
    expect(onDoubleTap).toHaveBeenCalledExactlyOnceWith(bubble);
  });

  it.each(['touchmove', 'touchcancel', 'contextmenu'])('cancels a pending menu on %s', (type) => {
    tap();
    bubble.dispatchEvent(new Event(type, {bubbles: true}));
    vi.runAllTimers();
    expect(onTap).not.toHaveBeenCalled();
  });

  it('cancels a pending menu on cleanup or removal', () => {
    tap();
    bubble.remove();
    vi.runAllTimers();
    expect(onTap).not.toHaveBeenCalled();
    element.append(bubble);
    tap();
    listeners.removeAll();
    vi.runAllTimers();
    expect(onTap).not.toHaveBeenCalled();
  });

  it('opens immediately for keyboard activation', () => {
    bubble.click();
    expect(onTap).toHaveBeenCalledOnce();
    expect(onDoubleTap).not.toHaveBeenCalled();
  });

  it.each(['ltr', 'rtl'])('does not open a menu when a tap deselects the last message (%s)', (direction) => {
    element.dir = direction;
    isSelecting = true;
    bubble.addEventListener('mousedown', (event) => {
      isSelecting = false;
      event.preventDefault();
      event.stopPropagation();
    }, {once: true});
    tap();
    vi.runAllTimers();
    expect(isSelecting).toBe(false);
    expect(onTap).not.toHaveBeenCalled();
    expect(onDoubleTap).not.toHaveBeenCalled();

    // The deselection must not count as the first tap of a quick reaction.
    tap();
    vi.runAllTimers();
    expect(onTap).toHaveBeenCalledOnce();
    expect(onDoubleTap).not.toHaveBeenCalled();
  });

  it('works the same in RTL', () => {
    element.dir = 'rtl';
    tap();
    tap(bubble, 10);
    expect(onDoubleTap).toHaveBeenCalledExactlyOnceWith(bubble);
    vi.runAllTimers();
    expect(onTap).not.toHaveBeenCalled();
  });
});
