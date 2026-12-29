/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {AiComposeTone, RichMessage, TextWithEntities} from '@layer';
import type {ComposeMessageWithAiArgs} from '@appManagers/aiTonesManager';
import {createRoot} from 'solid-js';
import styles from '@components/chat/dictation/enhance/enhance.module.scss';
import EnhanceController, {EnhanceFailure, EnhanceTarget} from '@components/chat/dictation/enhance/controller';
import {
  ENHANCE_STYLE,
  EnhanceStyle,
  getEnhanceLanguageName,
  getEnhanceStyleOfRequest,
  getEnhanceStyleTitle,
  getEnhanceToneStyles,
  isSameEnhanceStyle
} from '@components/chat/dictation/enhance/styles';
import {createDictationSubmenu, isDictationControlDisabled, setDictationControlDisabled} from '@components/chat/dictation/languagePill';
import setMenuItemChecked from '@helpers/dom/setMenuItemChecked';
import getEnhanceTranslateLanguages from '@components/chat/dictation/enhance/translateLanguages';
import Button from '@components/button';
import ButtonIcon from '@components/buttonIcon';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import createSubmenuTrigger from '@components/createSubmenuTrigger';
import createAiEditorIcon from '@components/chat/createAiEditorIcon';
import EmojiDocumentIcon from '@components/emojiDocumentIcon';
import Icon from '@components/icon';
import {toast, toastNew} from '@components/toast';
import Modes from '@config/modes';
import {EASE_OUT_BACK} from '@config/transitions';
import contextMenuController from '@helpers/contextMenuController';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {flattenRichMessageSummary} from '@lib/richMessage';
import I18n, {i18n} from '@lib/langPack';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {useAppState} from '@stores/appState';
import {animateIslandIn, animateIslandOut, ENHANCE_MOTION, type IslandMotion} from '@components/chat/dictation/exitTiming';
import noop from '@helpers/noop';

export type EnhanceControl = {
  element: HTMLElement;
  reset(): void;
  refresh(): void;
  closeMenu(): void;
  leave(): Promise<void>;
  dispose(): void;
};

const REVERT_MOTION: IslandMotion = {
  ...ENHANCE_MOTION,
  in: [{opacity: 0, transform: 'scale(.4)'}, {opacity: 1, transform: 'none'}],
  inTiming: {duration: 460, easing: EASE_OUT_BACK}
};
const TONE_ICON_SIZE = 24;

export function showEnhanceFailure(failure: EnhanceFailure) {
  if(failure !== 'limit') {
    toastNew({langPackKey: 'Error.AnError'});
    return;
  }

  const content = document.createDocumentFragment();
  const title = document.createElement('strong');
  title.append(i18n('Dictation.EnhanceLimitTitle'));
  content.append(title, document.createElement('br'), i18n('Dictation.EnhanceLimitText'));
  toast(content, undefined, 5000);
}

const checkable = (options: ButtonMenuItemOptionsVerifiable, on: boolean): ButtonMenuItemOptionsVerifiable => {
  const {onOpen} = options;
  options.onOpen = () => {
    onOpen?.();
    const element = options.element;
    if(!element) return;
    setMenuItemChecked(element, on);
    if(on && !element.querySelector('.btn-menu-item-icon-right')) {
      element.append(Icon('check', 'btn-menu-item-icon', 'btn-menu-item-icon-right'));
    }
  };
  return options;
};

export default function createEnhanceControl(target: EnhanceTarget): EnhanceControl {
  const {managers, peerId} = target;
  let disposed = false, leaving = false;
  const isGone = () => disposed || leaving;
  let menuGeneration = 0, openingGeneration: number;
  let tones: AiComposeTone[] = [];
  let translateLang: string;

  const loadTones = async() => {
    try {
      const loaded = await managers.aiTonesManager.getTones();
      if(!disposed) tones = loaded || [];
    } catch{}
  };
  void loadTones();

  const element = document.createElement('div');
  element.className = styles.enhance;
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', I18n.format('Dictation.Enhance', true));

  const split = document.createElement('div');
  split.className = styles.split;

  const main = Button(`${styles.main} rp-overflow`, {asDiv: !Modes.a11y});
  const icon = createAiEditorIcon();
  icon.classList.add(styles.icon);
  const label = document.createElement('span');
  label.className = styles.label;
  label.dir = 'auto';
  main.append(icon, label);

  const divider = document.createElement('span');
  divider.className = styles.divider;

  const buttons: ButtonMenuItemOptionsVerifiable[] = [];
  const chevron = ButtonMenuToggle({
    container: Button(`${styles.chevron} rp-overflow`, {asDiv: !Modes.a11y}),
    buttonOptions: {ariaLabel: 'Dictation.EnhanceSelectStyle'},
    direction: 'top-left',
    floatingDirection: 'top-end',
    buttons,
    canOpen: () => !isGone() && !isDictationControlDisabled(chevron) && openingGeneration === menuGeneration,
    onOpenBefore: async() => {
      openingGeneration = menuGeneration;
      await loadTones();
      buttons.splice(0, buttons.length, ...getMenuButtons());
    },
    onOpen: () => {
      buttons.forEach((button) => button.onOpen?.());
    }
  });
  chevron.append(Icon('arrowhead', styles.chevronIcon));
  split.append(main, divider, chevron);

  const revert = ButtonIcon(`undo ${styles.revert}`, {asDiv: !Modes.a11y, ariaLabel: 'Undo'});
  revert.hidden = true;
  element.append(split, revert);

  const controller = new EnhanceController({
    target,
    onFailure: (failure) => !disposed && showEnhanceFailure(failure),
    onChange: () => !disposed && render()
  });

  let shownLabel: string, revertShown = false;
  const render = () => {
    const busy = controller.isBusy;
    const text = controller.busyLabel ?? getEnhanceStyleTitle(controller.lastStyle);
    if(text !== shownLabel) label.textContent = shownLabel = text;
    element.classList.toggle(styles.busy, !!controller.busyStyle);
    if(controller.busyStyle) element.setAttribute('aria-busy', 'true');
    else element.removeAttribute('aria-busy');

    const canStyle = !busy && (controller.hasText || controller.isApplied);
    setDictationControlDisabled(main, !canStyle);
    setDictationControlDisabled(chevron, !canStyle);

    const showRevert = !!controller.original;
    setDictationControlDisabled(revert, busy);
    if(showRevert !== revertShown) {
      revertShown = showRevert;
      const hadFocus = !showRevert && revert.ownerDocument.activeElement === revert;
      revert.hidden = !showRevert;
      if(showRevert) animateIslandIn(revert, REVERT_MOTION);
      else if(hadFocus) main.focus();
    }
  };

  const getMenuButtons = (): ButtonMenuItemOptionsVerifiable[] => {
    const applied = controller.isApplied ? controller.lastStyle : undefined;
    const isChecked = (style: EnhanceStyle) => !!applied && isSameEnhanceStyle(applied, style);
    const styleRow = (style: EnhanceStyle): ButtonMenuItemOptionsVerifiable => {
      const row: ButtonMenuItemOptionsVerifiable = {
        regularText: getEnhanceStyleTitle(style),
        onClick: () => void controller.apply(style)
      };
      if(style.kind === 'enhance') {
        row.iconElement = createAiEditorIcon();
      } else if(style.kind === 'tone' && style.tone.emoji_id) {
        const docId = style.tone.emoji_id as DocId;
        // * put in by Solid: a component's result may be a function of it (a hot-reloadable one's is), never a node
        row.iconElement = createRoot((dispose) => {
          row.dispose = dispose;
          return (
            <span>
              <EmojiDocumentIcon
                docId={docId}
                managers={managers}
                color='primary-text-color'
                size={TONE_ICON_SIZE}
                class={styles.toneIcon}
              />
            </span>
          ) as HTMLElement;
        });
      } else {
        row.icon = 'ai_style_tone';
      }

      return checkable(row, isChecked(style));
    };

    const allStyles: ButtonMenuItemOptionsVerifiable = {
      icon: 'more_circle',
      text: 'Dictation.EnhanceAllStyles',
      onClick: () => void openAllStyles()
    };

    return [
      allStyles,
      getTranslateRow(applied),
      ...getEnhanceToneStyles(tones).map(styleRow),
      styleRow(ENHANCE_STYLE)
    ];
  };

  const getTranslateRow = (applied?: EnhanceStyle) => {
    const [appState] = useAppState();
    const current = translateLang ||
      appState.translationLanguages?.[peerId] ||
      I18n.langCodeNormalized() ||
      'en';
    const appliedLang = applied?.kind === 'translate' ? applied.lang : undefined;

    const title = document.createElement('span');
    const value = document.createElement('span');
    value.className = styles.menuValue;
    value.textContent = getEnhanceLanguageName(current);
    title.append(i18n('Translate'), ' ', value);

    return createSubmenuTrigger({
      options: {icon: 'premium_translate', regularText: title},
      direction: 'right-end',
      createSubmenu: async() => {
        const languages = getEnhanceTranslateLanguages(current);
        const rows = languages.map((lang) => checkable({
          regularText: getEnhanceLanguageName(lang),
          onClick: () => {
            translateLang = lang;
            void controller.apply({kind: 'translate', lang});
          }
        }, lang === appliedLang));
        return createDictationSubmenu(rows);
      }
    });
  };

  const openAllStyles = async() => {
    if(isGone() || controller.isBusy || !controller.hasText || target.refuses?.()) return;
    const {text, richMessage, isUnchanged} = controller.take();
    const {openAiEditorPopup} = await import('@components/popups/aiEditorPopup');
    if(isGone()) return;
    const apply = async(result: TextWithEntities, request?: ComposeMessageWithAiArgs, resultRich?: RichMessage) => {
      if(isGone() || (isUnchanged && !isUnchanged())) return;
      if(request?.toneNameOrId && !getEnhanceStyleOfRequest(request, tones)) await loadTones();
      if(isGone()) return;
      return controller.applyExternal(result, {
        source: {text, richMessage},
        isUnchanged,
        richMessage: resultRich,
        style: request ? getEnhanceStyleOfRequest(request, tones) : undefined
      });
    };
    const release = target.onPopupOpen?.();
    openAiEditorPopup({
      onClose: release,
      // * of the account the text is of: one whose session is over by now is not shown over the next
      managers,
      peerId,
      text: {_: 'textWithEntities', text: text.text, entities: text.entities || []},
      richMessage: richMessage?.input,
      initialTones: tones.length ? tones : undefined,
      onApply: (result, request) => apply({_: 'textWithEntities', text: result.text, entities: result.entities || []}, request),
      onApplyRichMessage: richMessage ?
        (result, request) => apply(flattenRichMessageSummary(result), request, result) :
        undefined
    }, hotReloadGuard.HotReloadGuard);
  };

  attachClickEvent(main, () => {
    if(disposed || isDictationControlDisabled(main)) return;
    void controller.apply(controller.lastStyle);
  });

  attachClickEvent(revert, () => {
    if(disposed || isDictationControlDisabled(revert)) return;
    void controller.revert();
  });

  render();
  animateIslandIn(element, ENHANCE_MOTION);

  return {
    element,
    reset: () => controller.reset(),
    refresh: () => !disposed && render(),
    closeMenu: () => {
      ++menuGeneration;
      contextMenuController.closeIfOpenedFrom(element);
    },
    leave: async() => {
      leaving = true;
      contextMenuController.closeIfOpenedFrom(element);
      await animateIslandOut(element, ENHANCE_MOTION, noop);
    },
    dispose: () => {
      if(disposed) return;
      contextMenuController.closeIfOpenedFrom(element);
      controller.reset();
      disposed = true;
    }
  };
}
