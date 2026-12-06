import {handleMenuKeyDown} from '@helpers/dom/menuKeyboard';
import getInlineArrowKeys from '@helpers/dom/getInlineArrowKeys';
import Modes from '@config/modes';
import flatten from '@helpers/array/flatten';
import contextMenuController from '@helpers/contextMenuController';
import cancelEvent from '@helpers/dom/cancelEvent';
import {AttachClickOptions, attachClickEvent, simulateClickEvent} from '@helpers/dom/clickEvent';
import findUpClassName from '@helpers/dom/findUpClassName';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import ListenerSetter from '@helpers/listenerSetter';
import {_i18n, FormatterArguments, i18n, LangPackKey} from '@lib/langPack';
import CheckboxField from '@components/checkboxField';
import {Chat, Document, User} from '@layer';
import {IS_MOBILE} from '@environment/userAgent';
import ripple from '@components/ripple';
import Icon from '@components/icon';
import RadioForm from '@components/radioForm';
import wrapAttachBotIcon from '@components/wrappers/attachBotIcon';
import {createRoot} from 'solid-js';
import {AvatarNew} from '@components/avatarNew';
import {ActiveAccountNumber} from '@lib/accounts/types';
import {putPreloader} from '@components/putPreloader';
import createNewBadge from '@components/newBadge';

type ButtonMenuItemInner = Omit<Parameters<typeof ButtonMenuSync>[0], 'listenerSetter'>;
let nextButtonMenuLabelId = 0;

type AvatarInfo = {
  accountNumber?: ActiveAccountNumber,
  peerId?: PeerId,
  peer?: Chat.channel | Chat.chat | User.user,
  active?: boolean,
  size?: number
};

export type ButtonMenuItemOptions = {
  id?: any;
  icon?: Icon,
  iconElement?: HTMLElement;
  emptyIcon?: boolean,
  iconDoc?: Document.document,
  avatarInfo?: AvatarInfo,
  danger?: boolean,
  new?: boolean,
  className?: string,
  text?: LangPackKey,
  textArgs?: FormatterArguments,
  regularText?: Parameters<typeof setInnerHTML>[1],
  onClick: (e: MouseEvent | TouchEvent) => any,
  checkForClose?: () => boolean,
  element?: HTMLElement,
  textElement?: HTMLElement,
  options?: AttachClickOptions,
  checkboxField?: CheckboxField,
  noCheckboxClickListener?: boolean,
  keepOpen?: boolean,
  separator?: boolean | HTMLElement,
  separatorDown?: boolean,
  multiline?: boolean,
  secondary?: boolean,
  loadPromise?: Promise<any>,
  waitForAnimation?: boolean,
  radioGroup?: string,
  inner?: (() => MaybePromise<ButtonMenuItemInner>) | ButtonMenuItemInner,
  dispose?: () => void,
  onOpen?: () => void,
  onClose?: () => void
  /* , cancelEvent?: true */
};

export type ButtonMenuItemOptionsVerifiable = ButtonMenuItemOptions & {
  verify?: () => boolean | Promise<boolean>
};

export function setButtonMenuItemLoading(
  options: ButtonMenuItemOptions,
  loading: boolean,
  element = options.element
) {
  const iconElement = element?.querySelector('.btn-menu-item-icon:not(.btn-menu-item-icon-right)');
  if(!element || !iconElement) {
    return;
  }

  element.classList.toggle('is-loading', loading);
  const preloader = iconElement.querySelector('.btn-menu-item-preloader');
  if(loading && !preloader) {
    const newPreloader = putPreloader(undefined, true);
    newPreloader.classList.add('btn-menu-item-preloader');
    iconElement.append(newPreloader);
  } else if(!loading) {
    preloader?.remove();
  }
}

/**
 * An item that cannot act where the menu was opened stays in place, dimmed and
 * inert, rather than disappearing: what the menu holds does not jump around.
 */
export function setButtonMenuItemDisabled(
  options: ButtonMenuItemOptions,
  disabled: boolean,
  element = options.element
) {
  if(!element) return;
  element.classList.toggle('is-disabled', disabled);
  if(disabled) element.setAttribute('aria-disabled', 'true');
  else element.removeAttribute('aria-disabled');
}

export function isButtonMenuItemDisabled(element: HTMLElement) {
  return element.classList.contains('is-disabled');
}

export function ButtonMenuItem(options: ButtonMenuItemOptions) {
  if(options.element) return [options.separator as HTMLElement, options.element].filter(Boolean);

  const {
    icon,
    iconDoc,
    iconElement,
    avatarInfo,
    className,
    text,
    onClick,
    checkboxField,
    noCheckboxClickListener,
    emptyIcon
  } = options;
  const el = document.createElement('div');
  const iconSplitted = icon?.split(' ');
  el.className = 'btn-menu-item rp-overflow' +
    (iconSplitted?.length > 1 ? ' ' + iconSplitted.slice(1).join(' ') : '') +
    (className ? ' ' + className : '') +
    (options.danger ? ' danger' : '');

  // a11y: each clickable item is a menuitem; tabindex makes it focusable while
  // the menu is open so the focus trap (Tab/Shift+Tab) and arrow-key navigation
  // can reach it. The menu element itself is visibility:hidden until `.active`,
  // so these are not tab-reachable until the menu is actually open.
  if(onClick || options.inner) {
    el.setAttribute('role', 'menuitem');
    if(Modes.a11y) el.tabIndex = 0;
  }

  if(IS_MOBILE) {
    ripple(el);
  }

  if(iconElement) {
    iconElement.classList.add('btn-menu-item-icon');
    el.append(iconElement);
  } else if(iconSplitted) {
    el.append(Icon(iconSplitted[0] as Icon, 'btn-menu-item-icon'));
  } else if(emptyIcon) {
    const iconPlaceholder = document.createElement('span');
    iconPlaceholder.classList.add('btn-menu-item-icon');
    el.append(iconPlaceholder);
  }

  let textElement = options.textElement;
  if(!textElement) {
    textElement = options.textElement = text ? i18n(text, options.textArgs) : document.createElement('span');
    if(options.regularText) {
      setInnerHTML(textElement, options.regularText);
      textElement.dir = '';
    }
  }

  if(iconDoc) {
    const iconElement = document.createElement('span');
    iconElement.classList.add('btn-menu-item-icon');
    el.append(iconElement);

    const isMobile = () => document.documentElement.classList.contains('is-mobile');

    options.loadPromise = wrapAttachBotIcon({
      doc: iconDoc,
      element: iconElement,
      size: 24,
      textColor: () => isMobile() ? 'secondary-text-color' : 'primary-text-color',
      strokeWidth: () => isMobile() ? .625 : .375
    });
  }

  if(avatarInfo) {
    const avatar = createRoot((dispose) => {
      options.dispose = dispose;
      return AvatarNew({
        size: /* avatarInfo.active ? 22 :  */24,
        ...avatarInfo
      });
    });
    avatar.node.classList.add('btn-menu-item-icon', 'is-external', 'btn-menu-item-avatar');
    if(avatarInfo.active) {
      avatar.node.classList.add('active');
    }
    el.append(avatar.node);
  }

  textElement.classList.add('btn-menu-item-text');
  el.append(textElement);

  if(options.new) {
    el.append(createNewBadge());
  }

  const keepOpen = !!checkboxField || !!options.keepOpen;

  // * cancel mobile keyboard close
  onClick && attachClickEvent(el, /* CLICK_EVENT_NAME !== 'click' || keepOpen ? */ /* async */(e) => {
    cancelEvent(e);
    // pointer events are off, but a key press still clicks
    if(isButtonMenuItemDisabled(el)) return;

    const menu = findUpClassName(e.target, 'btn-menu');
    if(menu && !menu.classList.contains('active')) {
      return;
    }

    // let closed = false;
    // if(!keepOpen && !options.checkForClose) {
    //   closed = true;
    //   contextMenuController.close();
    // }

    // wait for closing animation
    // if(options.waitForAnimation && rootScope.settings.animationsEnabled && !options.checkForClose) {
    //   await pause(125);
    // }

    onClick(e);
    if(options.checkForClose?.() === false) {
      return;
    }

    if(!keepOpen/*  && !closed */) {
      contextMenuController.close();
    }

    if(checkboxField && !noCheckboxClickListener/*  && result !== false */) {
      checkboxField.checked = checkboxField.input.type === 'radio' ? true : !checkboxField.checked;
    }
  }/*  : onClick */, options.options);

  if(checkboxField) {
    textElement.id ||= `btn-menu-item-label-${++nextButtonMenuLabelId}`;
    checkboxField.input.setAttribute('aria-labelledby', textElement.id);
    checkboxField.input.setAttribute('role', checkboxField.input.type === 'radio' ? 'menuitemradio' : 'menuitemcheckbox');
    el.setAttribute('role', 'none');
    el.removeAttribute('tabindex');
    el.append(checkboxField.label);
    el.classList.add('has-checkbox')
  }

  if(options.separator === true || options.separatorDown) {
    options.separator = document.createElement('hr');
    (options.separator as HTMLElement).setAttribute('role', 'separator');
  }

  if(options.secondary) {
    el.classList.add('is-secondary');
    options.multiline = true;
  }

  if(options.multiline) {
    el.classList.add('is-multiline');
  }

  if(options.inner) {
    el.append(Icon('next', 'btn-menu-item-icon', 'btn-menu-item-icon-right'));
    el.classList.add('has-inner');
    (el as any).inner = options.inner;
  }

  const ret: HTMLElement[] = [options.element = el];

  if(options.separator) {
    ret[options.separatorDown ? 'push' : 'unshift'](options.separator as HTMLElement);
  }

  return ret.filter(Boolean);
}

// * what each menu `ButtonMenuSync` made acts on, for the items `appendButtonMenuItems` adds to it later
const MENU_BUTTONS: WeakMap<HTMLElement, {buttons: ButtonMenuItemOptions[], listenerSetter?: ListenerSetter}> = new WeakMap();

function setButtonMenuListenerSetter(buttons: ButtonMenuItemOptions[], listenerSetter?: ListenerSetter) {
  if(listenerSetter) {
    buttons.forEach((b) => {
      (b.options ??= {}).listenerSetter = listenerSetter;
    });
  }
}

// Without the a11y layer: the ordinary tab model — plain action rows are tab
// stops activated by Enter/Space, native checkbox/radio controls own their focus.
function setButtonMenuTabStops(buttons: ButtonMenuItemOptions[]) {
  if(Modes.a11y) return;
  buttons.forEach(({element, onClick, checkboxField}) => {
    if(!onClick || checkboxField || !element?.classList.contains('btn-menu-item')) return;
    // * a row of actions of its own (a zoom's smaller and bigger) does nothing itself
    if(!element.hasAttribute('role') && element.querySelector('[role="menuitem"]')) return;
    element.tabIndex = 0;
  });
}

export function ButtonMenuSync({listenerSetter, buttons, radioGroups}: {
  buttons: ButtonMenuItemOptions[],
  radioGroups?: {
    name: string,
    onChange: (value: string, e: Event) => any,
    checked: number // idx
  }[],
  listenerSetter?: ListenerSetter
}) {
  const el: HTMLElement = document.createElement('div');
  el.classList.add('btn-menu');
  el.setAttribute('role', 'menu');

  if(radioGroups) {
    buttons.forEach((b) => {
      if(!b.radioGroup) {
        return;
      }

      b.checkboxField ??= new CheckboxField();
    });
  }

  setButtonMenuListenerSetter(buttons, listenerSetter);
  MENU_BUTTONS.set(el, {buttons, listenerSetter});

  // a separator stands between items: none ahead of the first one a `verify` left, nor past the last
  const elements = flatten(buttons.map(ButtonMenuItem));
  while(elements[0]?.tagName === 'HR') elements.shift();
  while(elements[elements.length - 1]?.tagName === 'HR') elements.pop();
  el.append(...elements);

  if(radioGroups) {
    radioGroups.forEach((group) => {
      const elements = buttons.filter((button) => button.radioGroup === group.name);

      const hr = document.createElement('hr');
      hr.setAttribute('role', 'separator');
      elements[0].element.replaceWith(hr);

      const container = RadioForm(elements.map((e, idx) => {
        const input = e.checkboxField.input;
        input.type = 'radio';
        input.setAttribute('role', 'menuitemradio');
        input.name = group.name;
        input.value = '' + +(idx === group.checked);
        input.checked = idx === group.checked;
        return {
          container: e.element,
          input: e.checkboxField.input
        };
      }), group.onChange);

      hr.before(container);
      container.append(hr);
    });
  }


  const add = listenerSetter ? listenerSetter.add(el) : el.addEventListener.bind(el);
  if(Modes.a11y) {
    add('keydown', handleMenuKeyDown);
    return el;
  }

  setButtonMenuTabStops(buttons);

  add('keydown', (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const item = target.closest<HTMLElement>('.btn-menu-item');
    const button = item && buttons.find(({element}) => element === item);

    const radioInput = button?.checkboxField?.input;
    const inlineKeys = getInlineArrowKeys();
    const radioStep = e.key === 'ArrowDown' || e.key === inlineKeys.next ? 1 :
      (e.key === 'ArrowUp' || e.key === inlineKeys.previous ? -1 : 0);
    if(
      target === radioInput &&
      radioInput.type === 'radio' &&
      radioStep &&
      button.radioGroup &&
      button.onClick
    ) {
      const group = buttons.filter((candidate) =>
        candidate.radioGroup === button.radioGroup &&
        candidate.checkboxField?.input.type === 'radio' &&
        candidate.checkboxField.input.name === radioInput.name &&
        candidate.onClick
      );
      const index = group.indexOf(button);
      const next = group[(index + radioStep + group.length) % group.length];
      if(next && next !== button) {
        cancelEvent(e);
        next.checkboxField.input.focus();
        simulateClickEvent(next.element);
      }
      return;
    }

    if(e.key !== 'Enter' && e.key !== ' ') return;

    const isActionRow = target === item && !!button?.onClick && !button.checkboxField;
    const isNativeChoice = target === button?.checkboxField?.input && !!button.onClick;
    if(!isActionRow && !isNativeChoice) return;

    cancelEvent(e);
    simulateClickEvent(item);
  });

  return el;
}

/**
 * Adds items to the end of a menu `ButtonMenuSync` made, while it is shown — for what only an answer
 * from the server tells (the links of a bank card). They act as the ones it was made with, from the
 * keyboard too: the menu's own handler finds them among its items.
 */
export function appendButtonMenuItems(menu: HTMLElement, buttons: ButtonMenuItemOptions[]) {
  const made = MENU_BUTTONS.get(menu);
  setButtonMenuListenerSetter(buttons, made?.listenerSetter);
  menu.append(...flatten(buttons.map(ButtonMenuItem)));
  made?.buttons.push(...buttons);
  setButtonMenuTabStops(buttons);
}

export default async function ButtonMenu(options: Parameters<typeof ButtonMenuSync>[0]) {
  const el = ButtonMenuSync(options);
  await Promise.all(options.buttons.map(({loadPromise}) => loadPromise));
  return el;
}
