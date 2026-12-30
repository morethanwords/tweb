import contextMenuController from '@helpers/contextMenuController';
import cancelEvent from '@helpers/dom/cancelEvent';
import {AttachClickOptions, attachClickEvent, hasMouseMovedSinceDown, isKeyboardClick} from '@helpers/dom/clickEvent';
import ListenerSetter from '@helpers/listenerSetter';
import ButtonIcon from '@components/buttonIcon';
import ButtonMenu, {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import filterAsync from '@helpers/array/filterAsync';
import {doubleRaf} from '@helpers/schedulers';
import callbackify from '@helpers/callbackify';
import {getAppWindow} from '@helpers/appWindow';
import {
  DEFAULT_MENU_WINDOW_MARGIN,
  fitFloatingMenuToWindow,
  getMenuMountTarget,
  FloatingMenuDirection,
  limitMenuHeight,
  MenuPositionPadding,
  positionFloatingMenu,
  positionMenuTrigger
} from '@helpers/positionMenu';
import {_i18n} from '@lib/langPack';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import ensureButtonSemantics from '@helpers/dom/ensureButtonSemantics';
import Modes from '@config/modes';
import verifyMenuItem from '@helpers/verifyMenuItem';

// TODO: refactor for attachClickEvent, because if move finger after touchstart, it will start anyway
export function ButtonMenuToggleHandler({
  el,
  onOpen,
  options,
  onClose
}: {
  el: HTMLElement,
  onOpen?: (e: Event) => any,
  options?: AttachClickOptions,
  onClose?: () => void
}) {
  ensureButtonSemantics(el);

  el.setAttribute('aria-haspopup', 'menu');
  el.setAttribute('aria-expanded', 'false');

  return attachClickEvent(el, (e) => {
    if(!el.classList.contains('btn-menu-toggle') || hasMouseMovedSinceDown(e)) return false;

    cancelEvent(e);

    if(el.classList.contains('menu-open')) {
      if(e.target && (e.target as HTMLElement).classList.contains('btn-menu')) {
        return;
      }

      contextMenuController.close();
    } else {
      const result = onOpen?.(e);
      const open = (element?: HTMLElement) => {
        const openedMenu = element ?? el.querySelector('.btn-menu') as HTMLDivElement;
        if(!openedMenu) {
          return;
        }

        el.setAttribute('aria-expanded', 'true');
        const activatedWithKeyboard = isKeyboardClick(e);
        contextMenuController.openBtnMenu(openedMenu, () => {
          el.setAttribute('aria-expanded', 'false');
          onClose?.();
        }, el, activatedWithKeyboard || !IS_TOUCH_SUPPORTED);
      };

      callbackify(result, open);
    }
  }, options);
}

export function filterButtonMenuItems(buttons: ButtonMenuItemOptionsVerifiable[]) {
  return filterAsync(buttons, verifyMenuItem);
}

export function createButtonMenuVisibility(
  button: HTMLElement,
  buttons: ButtonMenuItemOptionsVerifiable[],
  hide?: () => boolean
) {
  let changeId = 0;
  return () => {
    const id = ++changeId;
    void filterButtonMenuItems(buttons).then((items) => {
      if(id === changeId) {
        button.classList.toggle('hide', (hide?.() ?? false) || !items.length);
      }
    });
  };
}

export type ButtonMenuDirection = 'bottom-left' | 'bottom-right' | 'bottom-center' | 'top-left' | 'top-right'

export default function ButtonMenuToggle({
  buttonOptions,
  listenerSetter: attachListenerSetter,
  container,
  direction,
  buttons,
  onOpenBefore,
  onOpen,
  onClose,
  onCloseAfter,
  noIcon,
  icon = 'more',
  appendTo,
  floatingDirection,
  positionPadding,
  canOpen
}: {
  buttonOptions?: Parameters<typeof ButtonIcon>[1],
  listenerSetter?: ListenerSetter,
  container?: HTMLElement
  appendTo?: HTMLElement,
  direction: ButtonMenuDirection,
  floatingDirection?: FloatingMenuDirection,
  buttons: ButtonMenuItemOptionsVerifiable[],
  onOpenBefore?: (e: Event) => any,
  onOpen?: (e: Event, element: HTMLElement) => any,
  onClose?: () => void,
  onCloseAfter?: () => void,
  noIcon?: boolean,
  icon?: (string & {}) | Icon,
  positionPadding?: MenuPositionPadding,
  canOpen?: () => boolean
}) {
  const resolvedButtonOptions = buttonOptions ? {...buttonOptions} : {};
  // Without the a11y layer a toggle given button options is a <div>, as it was
  // before the layer; `ariaLabel` alone does not count, callers added it for
  // the layer only, and an explicit `asDiv` wins.
  if(
    !Modes.a11y &&
    buttonOptions &&
    buttonOptions.asDiv === undefined &&
    Object.keys(buttonOptions).some((key) => key !== 'ariaLabel')
  ) {
    resolvedButtonOptions.asDiv = true;
  }
  if(!container && !resolvedButtonOptions.ariaLabel) {
    resolvedButtonOptions.ariaLabel = 'MultiAccount.More';
  }

  const button = container ?? ButtonIcon(noIcon ? undefined : icon, resolvedButtonOptions);
  if(container && buttonOptions?.ariaLabel) {
    _i18n(button, buttonOptions.ariaLabel, undefined, 'aria-label');
  }

  const autoPosition = !appendTo;
  button.classList.add('btn-menu-toggle');

  const listenerSetter = new ListenerSetter();

  const clearCloseTimeout = () => {
    clearTimeout(closeTimeout);
    closeTimeout = undefined;
  };

  const canDeleteTextElementsOnClose = buttons.filter((button) => !button.textElement);
  const previousButtons = buttons.slice();
  const ownLabelsCount = canDeleteTextElementsOnClose.length, ownButtonsCount = previousButtons.length;
  const ownElements = new Map(buttons.filter((button) => button.element).map((button) => [button, button.element]));

  let element: HTMLElement | undefined, closeTimeout: number | undefined, tempId = 0, shownButtons: ButtonMenuItemOptionsVerifiable[] | undefined;

  const finishClose = () => {
    clearCloseTimeout();
    onCloseAfter?.();
    listenerSetter.removeAll();
    new Set([...(shownButtons ?? []), ...buttons]).forEach((button) => {
      try {button.dispose?.();} catch{}
      button.element = ownElements.get(button);
    });
    // Rebuild generated labels on the next open so they pick up the current language.
    canDeleteTextElementsOnClose.forEach((button) => delete button.textElement);
    // the items made for this opening alone (the accounts in the main menu) are not kept
    canDeleteTextElementsOnClose.length = ownLabelsCount;
    previousButtons.length = ownButtonsCount;
    shownButtons = undefined;
    element?.remove();
    // the pieces the next opening takes again (separators, icons, a badge) would keep the whole menu they were in
    element?.replaceChildren();
    element = undefined;
  };

  ButtonMenuToggleHandler({
    el: button,
    onOpen: async(e) => {
      const _tempId = ++tempId;
      await onOpenBefore?.(e);
      if(_tempId !== tempId) return;
      if(canOpen && !canOpen()) return;
      const filteredButtons = await filterButtonMenuItems(buttons);
      if(_tempId !== tempId) return;
      if(closeTimeout) {
        const prevShown = shownButtons;
        const sameButtons = !!prevShown && filteredButtons.length === prevShown.length &&
          filteredButtons.every((button, idx) => button === prevShown[idx]);
        if(sameButtons && element?.isConnected) {
          clearCloseTimeout();
          return element;
        }

        finishClose();
      }

      if(!filteredButtons.length) {
        return;
      }

      shownButtons = filteredButtons;

      const newButtons = filteredButtons.slice().filter((button) => !previousButtons.includes(button));
      previousButtons.push(...newButtons);
      canDeleteTextElementsOnClose.push(...newButtons.filter((button) => !button.textElement));

      const _element = element = await ButtonMenu({
        buttons: filteredButtons,
        listenerSetter
      });
      if(_tempId !== tempId) return;
      _element.classList.add(direction);
      if(direction === 'bottom-center') {
        _element.style.setProperty('--parent-half-width', ((container ?? button).clientWidth / 2) + 'px');
      }

      await onOpen?.(e, _element);
      if(_tempId !== tempId) return;

      const padding = positionPadding ?? {top: 8, bottom: 8};
      if(autoPosition && !floatingDirection) {
        // Measured before the menu is put in, while the layout is still clean.
        const {top, bottom} = button.getBoundingClientRect();
        const room = direction.startsWith('top') ?
          top - (padding.bottom ?? 0) :
          getAppWindow().innerHeight - bottom - (padding.top ?? 0);
        limitMenuHeight(_element, room - DEFAULT_MENU_WINDOW_MARGIN);
      }

      const mountTarget = appendTo ?? getMenuMountTarget(button);
      mountTarget.append(_element);
      if(autoPosition) {
        if(floatingDirection) {
          fitFloatingMenuToWindow(_element);
          positionFloatingMenu(
            button.getBoundingClientRect(),
            _element,
            floatingDirection,
            [0, 8]
          );
        } else {
          positionMenuTrigger(
            button,
            _element,
            direction,
            padding
          );
        }
      }
      await doubleRaf();
      if(_tempId !== tempId) {
        _element.remove();
        return;
      }

      if(canOpen && !canOpen()) {
        _element.remove();
        return;
      }

      return _element
    },
    options: {
      listenerSetter: attachListenerSetter
    },
    onClose: () => {
      ++tempId;
      clearCloseTimeout();
      onClose?.();

      closeTimeout = window.setTimeout(finishClose, 300);
    }
  });

  return button;
}
