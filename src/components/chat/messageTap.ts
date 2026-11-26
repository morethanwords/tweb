import ListenerSetter from '@helpers/listenerSetter';
import cancelEvent from '@helpers/dom/cancelEvent';

// * Android's (ViewConfiguration.getDoubleTapTimeout)
const DOUBLE_TAP_TIMEOUT = 300;
const DOUBLE_TAP_SLOP = 24;

/**
 * A tap on a message opens its menu (touch screens); a second tap on it soon after puts a quick reaction on it
 * instead, where there is one to put - only there does the first wait for it (Android's `hasDoubleTap`). A mouse's
 * clicks (a touch screen's laptop) open the menu at once: its double click is the chat's (a reply, `ChatBubbles`).
 *
 * Decided on the click, not on the press: a text spoiler's capture listener takes its reveal's click first. And a tap
 * is the menu's only when nothing else took it: not the press, which something under the target stopped (a quote that
 * folds, a sticker, the selection letting go of the last message), nor the click, which a handler of the document's
 * cancelled (a component's: a checklist's item) - so the menu is opened once the click is through.
 */
export default function attachMessageTap(options: {
  element: HTMLElement,
  listenerSetter: ListenerSetter,
  // * the message (or an album's item) a tap on this target is the menu's of, if it is one's at all
  getBubble: (event: MouseEvent) => HTMLElement,
  // * whether a second tap on it would do anything
  canDoubleTap: (bubble: HTMLElement) => boolean,
  // * a press on it begins: what `canDoubleTap` needs to know can be looked up before the click
  onPress?: (bubble: HTMLElement) => void,
  onTap: (event: MouseEvent) => void,
  onDoubleTap: (bubble: HTMLElement) => void
}) {
  const {element, listenerSetter} = options;
  let pending: {event: MouseEvent, bubble: HTMLElement, timer: number};
  // * the press's message, as it began, while nothing under the target has taken the press
  let pressBubble: HTMLElement;
  let pressReached = false;
  let pressByMouse = false;
  // * a double tap reacted: the double click a touch screen's laptop makes of it too is not the chat's (a reply)
  let doubleTapped = false;
  // * a press anywhere else while a tap waits (the composer's menus, the topbar) is what the user does instead
  let outsideDocument: Document;
  const onOutsidePress = (event: Event) => {
    if(!element.contains(event.target as Node)) clear();
  };
  const clear = () => {
    if(pending) window.clearTimeout(pending.timer);
    pending = undefined;
    outsideDocument?.removeEventListener('pointerdown', onOutsidePress, true);
    outsideDocument = undefined;
  };

  listenerSetter.addCleanup(clear);
  listenerSetter.add(element)('touchmove', clear, {passive: true});
  listenerSetter.add(element)('touchcancel', clear);
  listenerSetter.add(element)('contextmenu', clear);
  listenerSetter.add(element)('pointerdown', (event) => {
    if(!event.isPrimary) return;
    pressByMouse = event.pointerType === 'mouse';
    if(event.button !== 0 || pressByMouse || !options.onPress) return;
    const bubble = options.getBubble(event);
    if(bubble) options.onPress(bubble);
  }, {capture: true, passive: true});
  listenerSetter.add(element)('dblclick', (event) => {
    if(!doubleTapped) return;
    doubleTapped = false;
    event.stopImmediatePropagation();
  }, {capture: true});
  // * before anything under the target has it: the selection may let go of the last message on this press, and its
  // * click is the selection's still
  listenerSetter.add(element)('mousedown', (event) => {
    doubleTapped = false;
    pressReached = false;
    pressBubble = event.button === 0 ? options.getBubble(event) : undefined;
    if(!pressBubble) clear();
  }, {capture: true});
  // * here only if nothing under the target stopped it; held, as a menu's press always was: the focus stays where it is
  listenerSetter.add(element)('mousedown', (event) => {
    if(!pressBubble) return;
    pressReached = true;
    cancelEvent(event);
  });
  listenerSetter.add(element)('click', (event) => {
    // * the keyboard's or assistive technology's: the menu at once, never a double tap
    if(event.detail === 0) {
      clear();
      const bubble = !event.defaultPrevented && options.getBubble(event);
      if(bubble) {
        cancelEvent(event);
        options.onTap(event);
      }

      return;
    }

    const reached = pressReached;
    pressReached = false;
    pressBubble = undefined;
    const bubble = reached && !event.defaultPrevented && event.button === 0 && options.getBubble(event);
    if(!bubble) {
      clear();
      return;
    }

    const previous = pending;
    clear();
    if(
      !pressByMouse &&
      previous?.bubble === bubble &&
      Math.hypot(event.clientX - previous.event.clientX, event.clientY - previous.event.clientY) <= DOUBLE_TAP_SLOP
    ) {
      doubleTapped = true;
      options.onDoubleTap(bubble);
      return;
    }

    pending = {
      event,
      bubble,
      timer: window.setTimeout(() => {
        clear();
        if(!event.defaultPrevented && bubble.isConnected && options.getBubble(event) === bubble) {
          options.onTap(event);
        }
      }, !pressByMouse && options.canDoubleTap(bubble) ? DOUBLE_TAP_TIMEOUT : 0)
    };
    // * the window the chat is in now (Document PiP too)
    outsideDocument = element.ownerDocument;
    outsideDocument.addEventListener('pointerdown', onOutsidePress, {capture: true, passive: true});
  });
}
