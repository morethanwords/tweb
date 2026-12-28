import type Chat from '@components/chat/chat';
import type {Middleware, MiddlewareHelper} from '@helpers/middleware';
import type {MyMessage} from '@appManagers/appMessagesManager';
import appNavigationController, {type NavigationItem} from '@components/appNavigationController';
import {canReactToMessage} from '@components/chat/quickReaction';
import {getOverlayRoot, onAppWindowChange, setAppWindowTimeout} from '@helpers/appWindow';
import ListenerSetter from '@helpers/listenerSetter';
import liteMode from '@helpers/liteMode';
import {positionFloatingMenu} from '@helpers/positionMenu';
import styles from '@components/chat/hoverReactionsMenu.module.scss';

const OPEN_DELAY = 200;
// * the way between the button and the strip may cut a corner outside both
const CLOSE_DELAY = 200;
const FADE_DURATION = 200;

export type HoverReactionsMenu = {
  isOpen: () => boolean,
  close: () => void
};

/**
 * The pointer staying on a message's quick reaction button opens the strip of all its reactions next to it, as
 * tdesktop's does, and leaving both closes it. `onLeave`: the pointer has left the message too, or a reaction is picked
 */
export default function attachHoverReactionsMenu({chat, message, button, middleware, onLeave}: {
  chat: Chat,
  message: MyMessage,
  button: HTMLElement,
  middleware: Middleware,
  onLeave: () => void
}): HoverReactionsMenu {
  let cancelOpen: (() => void) | undefined, cancelClose: (() => void) | undefined;
  let helper: MiddlewareHelper | undefined, element: HTMLElement | undefined;
  // * Escape closes the strip, not the chat under it
  const navigationItem: NavigationItem = {
    type: 'menu',
    noHistory: true,
    noBlurOnPop: true,
    onPop: () => close()
  };

  const close = () => {
    cancelOpen?.();
    cancelClose?.();
    cancelOpen = cancelClose = undefined;
    if(!helper) return;

    const closing = helper;
    helper = undefined;
    if(!element) {
      closing.destroy();
      return;
    }

    appNavigationController.removeItem(navigationItem);
    element.classList.remove('active');
    // * the button goes too when a reaction is picked, its message stays
    if(element.contains(element.ownerDocument.activeElement)) (button.closest<HTMLElement>('.bubble') ?? button).focus({preventScroll: true});
    // * a second click while it fades would take the picked reaction back
    element.inert = true;
    element = undefined;
    setAppWindowTimeout(() => closing.destroy(), liteMode.isAvailable('animations') ? FADE_DURATION : 0);
  };

  const open = async() => {
    if(helper || !middleware() || !canReactToMessage(message)) return;

    const opening = helper = middleware.create();
    const menuMiddleware = opening.get();
    const menu = chat.contextMenu.createReactionsMenu({message, middleware: menuMiddleware, close: onLeave});
    menuMiddleware.onDestroy(() => menu.cleanup());
    try {
      await menu.init(message);
      await menu.rendered;
    } catch{
      // * left while it was loading, or it could not load: the next stay tries again
      if(helper === opening) close();
      return;
    }

    // * a single reaction is the button's own
    if(helper !== opening || !middleware() || menu.container.childElementCount < 2) return;

    const container = element = document.createElement('div');
    container.classList.add('btn-menu', 'contextmenu', 'has-items-wrapper', styles.menu);
    container.append(menu.widthContainer);
    getOverlayRoot().append(container);
    positionFloatingMenu(button.getBoundingClientRect(), container, 'top-center');
    container.classList.add('active');
    appNavigationController.pushItem(navigationItem);

    const listenerSetter = new ListenerSetter();
    let over: Node;
    const onPointerOver = (e: Event) => {
      if(element !== container) return;
      over = e.target as Node;
      if(container.contains(over) || button.contains(over)) {
        cancelClose?.();
        cancelClose = undefined;
        return;
      }

      cancelClose ??= setAppWindowTimeout(() => {
        if(button.parentElement?.contains(over)) close();
        else onLeave();
      }, CLOSE_DELAY);
    };

    const {documentElement} = container.ownerDocument;
    listenerSetter.add(documentElement)('mouseover', onPointerOver, {capture: true, passive: true});
    listenerSetter.add(documentElement)('mouseleave', onPointerOver);
    // * the button goes with its message, the strip does not
    listenerSetter.add(chat.bubbles.scrollable.container)('scroll', () => {
      if(element === container && !container.matches(':hover')) close();
    }, {passive: true});

    // * the strip moves with the client to another window (Document PiP), its listeners do not
    const stopWatchingWindow = onAppWindowChange(onLeave);

    menuMiddleware.onDestroy(() => {
      stopWatchingWindow();
      listenerSetter.removeAll();
      container.remove();
      // * the chat has gone away with the button
      if(element === container) {
        appNavigationController.removeItem(navigationItem);
        cancelClose?.();
        helper = element = undefined;
      }
    });
  };

  // * on a move, not on entering: the button may come up under a resting pointer
  button.addEventListener('mousemove', (e) => {
    if(!e.buttons) cancelOpen ??= setAppWindowTimeout(open, OPEN_DELAY);
  });
  button.addEventListener('mouseleave', () => {
    if(!element) close();
  });

  return {isOpen: () => !!element, close};
}
