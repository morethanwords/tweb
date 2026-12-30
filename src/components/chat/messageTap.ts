import ListenerSetter from '@helpers/listenerSetter';
import cancelEvent from '@helpers/dom/cancelEvent';

// * Android's (ViewConfiguration.getDoubleTapTimeout)
const DOUBLE_TAP_TIMEOUT = 300;
const DOUBLE_TAP_SLOP = 24;

/**
 * Decided on the click, not on the press: a text spoiler's capture listener takes its reveal's click first. A tap is
 * the menu's only when nothing else took it (the press or the click), so the menu opens once the click is through.
 * A mouse's double click is the chat's (a reply, `ChatBubbles`).
 */
export default function attachMessageTap(options: {
  element: HTMLElement,
  listenerSetter: ListenerSetter,
  getBubble: (event: MouseEvent) => HTMLElement | null | undefined,
  canDoubleTap: (bubble: HTMLElement) => boolean,
  onPress?: (bubble: HTMLElement) => void,
  onTap: (event: MouseEvent) => void,
  onDoubleTap: (bubble: HTMLElement) => void
}) {
  const {element, listenerSetter} = options;
  let pending: {event: MouseEvent, bubble: HTMLElement, timer: number} | undefined;
  let pressBubble: HTMLElement | null | undefined;
  let pressReached = false;
  let pressByMouse = false;
  // * a double tap reacted: the double click a touch screen's laptop makes of it too is not the chat's (a reply)
  let doubleTapped = false;
  // * a press anywhere else while a tap waits (the composer's menus, the topbar) is what the user does instead
  let outsideDocument: Document | undefined;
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
  listenerSetter.add(element)('contextmenu', (event) => {
    clear();
    if(!pressByMouse || event.button !== 2) return;
    options.onTap(event);
    // ChatSelection listens on the same container and would take this right click for a long press.
    if(event.defaultPrevented) event.stopImmediatePropagation();
  });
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
      previous && previous.bubble === bubble &&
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
    outsideDocument = element.ownerDocument;
    outsideDocument.addEventListener('pointerdown', onOutsidePress, {capture: true, passive: true});
  });
}
