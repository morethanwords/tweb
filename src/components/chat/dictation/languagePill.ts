/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type ListenerSetter from '@helpers/listenerSetter';
import type {Middleware} from '@helpers/middleware';
import type {LangPackKey} from '@lib/langPack';
import styles from '@components/chat/dictation/languagePill.module.scss';
import Button from '@components/button';
import ButtonIcon from '@components/buttonIcon';
import ButtonMenu, {type ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import createSubmenuTrigger from '@components/createSubmenuTrigger';
import Icon from '@components/icon';
import {getDictationLanguageName, getLanguageName, getVariantFullName, getVariantName} from '@components/chat/dictation/languageNames';
import Modes from '@config/modes';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import createContextMenu from '@helpers/dom/createContextMenu';
import setAriaDisabled from '@helpers/dom/setAriaDisabled';
import setMenuItemChecked from '@helpers/dom/setMenuItemChecked';
import {limitMenuHeight, positionFloatingMenuInRoom} from '@helpers/positionMenu';
import {getDictationModel} from '@lib/dictation/dictationEngine';
import {getDictationVariant, hasDictationVariants} from '@lib/dictation/dictationPreferences';
import {getTinyAsrVariants} from '@lib/dictation/tinyasr';
import {getBaseLanguage} from '@lib/dictation/tinyasr/catalog';
import I18n, {i18n} from '@lib/langPack';

export {styles as dictationIslandStyles};

type DictationButtonOptions = {
  ariaLabel?: LangPackKey,
  listenerSetter?: ListenerSetter,
  icon?: Icon,
  ripple?: boolean
};

/**
 * A control of a field that is listened to: a button with a name of its own, a tab stop with the a11y layer only; a
 * press leaves the focus where it is (the caret stays in the field the words go to).
 */
export function createDictationButton(className: string, options: DictationButtonOptions = {}) {
  const buttonOptions = {noRipple: options.ripple ? undefined : true as const, asDiv: !Modes.a11y, ariaLabel: options.ariaLabel};
  const button = options.icon ? ButtonIcon(`${options.icon} ${className}`, buttonOptions) : Button(className, buttonOptions);
  const preventFocus = (e: Event) => e.preventDefault();
  if(options.listenerSetter) options.listenerSetter.add(button)('mousedown', preventFocus);
  else button.addEventListener('mousedown', preventFocus);
  return button;
}

/**
 * A control of a field that is listened to (or of Enhance) that can do nothing now: said so, seen so, its press ignored
 * — and, unlike a disabled one, keeping the focus it has
 */
export function setDictationControlDisabled(element: HTMLElement, disabled: boolean) {
  element.classList.toggle(styles.disabled, disabled);
  setAriaDisabled(element, disabled);
}

export function isDictationControlDisabled(element: HTMLElement) {
  return element.getAttribute('aria-disabled') === 'true';
}

export function createDictationIsland(className: string, options?: DictationButtonOptions) {
  return createDictationButton(`${styles.island} rp-overflow ${className}`, {...options, ripple: true});
}

export function createDictationSettingsButton(onClick: () => void, listenerSetter?: ListenerSetter) {
  const button = createDictationIsland(styles.gear, {icon: 'settings', ariaLabel: 'Dictation.Settings', listenerSetter});
  attachClickEvent(button, onClick, {listenerSetter});
  return button;
}

export class DictationLanguagePill {
  public readonly element: HTMLElement;
  private name: HTMLElement;

  constructor(listenerSetter?: ListenerSetter) {
    const element = this.element = createDictationIsland(styles.pill, {listenerSetter});
    const name = this.name = document.createElement('span');
    name.className = styles.languageName;
    element.append(Icon('language', styles.globe), name, Icon('down', styles.chevron));
    this.setLanguage(undefined);
  }

  /** `lang`: the tag listened in; none while the language is being detected */
  public setLanguage(lang: string | undefined) {
    const detecting = !lang;
    const name = detecting ? undefined : getDictationLanguageName(lang);
    this.name.classList.toggle(styles.detecting, detecting);
    if(detecting) {
      this.name.replaceChildren(i18n('Dictation.Detecting'));
      this.name.removeAttribute('dir');
    } else {
      this.name.textContent = name;
      this.name.dir = 'auto';
    }

    this.element.setAttribute('aria-label', I18n.format('Dictation.ChangeLanguage', true, [
      detecting ? I18n.format('Dictation.Detecting', true) : name
    ]));
  }
}

/**
 * The language menu opens from `target` (a pill; on a press, `listenForClick`, as well as a right click or a long press),
 * above it from its inline start - below where it does not fit above and there is more room there - scrolling in the
 * room of its side. Its buttons are made anew for every opening. Returns its removal, which takes only the menu's own
 * listeners: they are of a listener setter of its own, never the owner's (the removal would take all of the owner's with
 * them — the composer's microphone and menus).
 */
export function attachDictationLanguageMenu(target: HTMLElement, options: {
  getButtons: () => Promise<ButtonMenuItemOptionsVerifiable[]>,
  listenForClick?: boolean,
  middleware?: Middleware
}) {
  let buttons: ButtonMenuItemOptionsVerifiable[] = [];
  // * the menu's own, under the long-lived one it is given (the composer's): its removal takes what it registered there
  const own = options.middleware?.() ? options.middleware.create() : undefined;
  const menu = createContextMenu({
    buttons: [],
    filterButtons: async() => buttons = await options.getButtons(),
    onOpenBefore: () => buttons.forEach((button) => button.onOpen?.()),
    onClose: () => buttons.forEach((button) => {
      button.onClose?.();
      button.dispose?.();
    }),
    listenTo: target,
    listenForClick: options.listenForClick ?? true,
    middleware: own?.get() ?? options.middleware,
    position: (_, element, target) => {
      positionFloatingMenuInRoom(target.getBoundingClientRect(), element, 'top-start', [0, 8]);
    }
  });
  return Object.assign(() => {
    menu.destroy();
    own?.destroy();
  }, {close: menu.close});
}

export type DictationLanguageMenuOptions = {
  own: string[],
  onDevice: string[],
  server?: string[],
  isOwnViaGoogle?: (lang: string) => boolean,
  label?: (lang: string, name: string) => Promise<string> | string,
  autoDetect: boolean,
  chosen: string[],
  onAutoDetect: () => void,
  onPick: (lang: string, onGoogleServers: boolean) => void,
  onPickVariant: (base: string, tag: string) => void
};

function checked(button: ButtonMenuItemOptionsVerifiable, on: boolean): ButtonMenuItemOptionsVerifiable {
  const {onOpen} = button;
  return Object.assign(button, {
    icon: on ? 'check' : undefined,
    emptyIcon: !on,
    onOpen: () => {
      onOpen?.();
      if(button.element) setMenuItemChecked(button.element, on);
    }
  } satisfies Partial<ButtonMenuItemOptionsVerifiable>);
}

/**
 * A submenu of the dictation's menus: built, then its rows' `onOpen` run — a checkable row's state (`menuitemcheckbox`,
 * `aria-checked`) told to assistive technology, as a menu's own rows have it on its opening. Held to the window's
 * height and scrolled, however few its rows: a short or zoomed window cuts any list
 */
export async function createDictationSubmenu(buttons: ButtonMenuItemOptionsVerifiable[]) {
  const menu = await ButtonMenu({buttons});
  limitMenuHeight(menu);
  buttons.forEach((button) => button.onOpen?.());
  return menu;
}

export async function getDictationLanguageButtons(options: DictationLanguageMenuOptions): Promise<ButtonMenuItemOptionsVerifiable[]> {
  const {chosen} = options;
  // * a language a model serves is its base code here: one row, whatever region it is listed with
  const rowOf = (lang: string) => getDictationModel(lang) ? getBaseLanguage(lang) : lang;
  const own = [...new Set(options.own.map(rowOf))];
  const ownTags = new Set(own.map((lang) => lang.toLowerCase()));
  const ownBases = new Set(own.map(getBaseLanguage));
  // * the same tag, or a bare language that a listed regional one already stands for; other regions stay
  const others = (langs: string[]) => [...new Set(langs.map(rowOf))]
  .filter((lang) => !ownTags.has(lang.toLowerCase()) && (lang.includes('-') || !ownBases.has(getBaseLanguage(lang))))
  .map((lang) => ({lang, name: getLanguageName(lang)}))
  .sort((a, b) => a.name.localeCompare(b.name));
  const label = (lang: string, name: string) => options.label ? options.label(lang, name) : name;

  const button = (lang: string, text: string, onGoogleServers: boolean, separator?: boolean) => checked({
    regularText: text,
    separator,
    onClick: () => options.onPick(lang, onGoogleServers)
  }, chosen.includes(lang));

  const row = async(lang: string, name: string, separator?: boolean) => {
    if(!getDictationModel(lang) || !hasDictationVariants(lang)) return button(lang, await label(lang, name), false, separator);
    const current = getDictationVariant(lang);
    const text = document.createElement('span');
    const subtitle = document.createElement('span');
    subtitle.classList.add('btn-menu-item-subtitle', styles.menuSubtitle);
    subtitle.textContent = getVariantName(current);
    text.append(await label(lang, name), subtitle);
    const trigger = createSubmenuTrigger<Pick<ButtonMenuItemOptionsVerifiable, 'multiline'>>({
      options: {regularText: text, separator, multiline: true},
      direction: 'right-end',
      createSubmenu: async() => {
        const buttons = getTinyAsrVariants(lang).map((tag) => checked({
          regularText: getVariantFullName(tag),
          onClick: () => options.onPickVariant(lang, tag)
        }, tag === current));
        return createDictationSubmenu(buttons);
      }
    });
    return checked(trigger, chosen.includes(lang));
  };

  const automatic = checked({
    text: 'SpeechToText.AutoDetect',
    onClick: options.onAutoDetect
  }, options.autoDetect || !chosen.length);

  const ownRows = await Promise.all(own.map(async(lang, i) => {
    const name = getLanguageName(lang);
    if(options.isOwnViaGoogle?.(lang)) return button(lang, I18n.format('Dictation.ViaGoogle', true, [name]), true, !i);
    return row(lang, name, !i);
  }));
  const rest = await Promise.all(others(options.onDevice).map(({lang, name}, i) => row(lang, name, !i)));
  const buttons = [automatic, ...ownRows, ...rest];

  const viaGoogle = others(options.server ?? []);
  if(viaGoogle.length) buttons.push(createSubmenuTrigger({
    options: {icon: 'cloud', text: 'Dictation.MoreViaGoogle', separator: true},
    direction: 'right-end',
    createSubmenu: () => createDictationSubmenu(viaGoogle.map(({lang, name}) => button(lang, name, true)))
  }));

  return buttons;
}
