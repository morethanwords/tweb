/*
 * The composer side of AI translate: a translate button next to Send (short
 * click translates, long press opens the language picker) and, optionally,
 * Enter translating instead of sending.
 *
 * Attached to ChatInput purely through method patches — see `contracts.ts`
 * for the members this relies on.
 */

import type ChatInput from '@components/chat/input';
import type {PluginContext} from '@/plugins/sdk/plugin';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {attachContextMenuListener} from '@helpers/dom/attachContextMenuListener';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import cancelEvent from '@helpers/dom/cancelEvent';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import isSendShortcutPressed from '@helpers/dom/isSendShortcutPressed';
import {putPreloader} from '@components/putPreloader';
import {toastNew} from '@components/toast';
import confirmationPopup from '@components/confirmationPopup';
import {openSettingsTab} from '@/plugins/sdk/ui';
import {aiTranslateSettings} from '@/plugins/aiTranslate/settings';
import {AiTranslateSettingsTab} from '@/plugins/aiTranslate/settingsTab';
import {translateText} from '@/plugins/aiTranslate/translateService';
import {gatherContext} from '@/plugins/aiTranslate/contextGatherer';
import {getLanguageName} from '@/plugins/aiTranslate/languageNames';

/** Desktop long-press threshold; touch uses the platform's contextmenu. */
export const LONG_PRESS_MS = 450;

type InputParts = {
  button: HTMLButtonElement,
  preloader?: HTMLElement,
  indicator?: HTMLElement,
  busy: boolean
};

const parts = new WeakMap<ChatInput, InputParts>();

export function getTranslateButton(input: ChatInput) {
  return parts.get(input)?.button;
}

function openConfigPopup() {
  import('@/plugins/aiTranslate/configPopup').then(({openTranslateConfigPopup}) => {
    openTranslateConfigPopup();
  });
}

function constructButton(input: ChatInput) {
  if(parts.has(input) || !input.btnSendContainer) return;

  const button = input.createButtonIcon('premium_translate btn-custom-action hide');
  const state: InputParts = {button, busy: false};
  parts.set(input, state);

  let longPressed = false;
  const onLongPress = () => {
    longPressed = true;
    openConfigPopup();
  };

  // Touch: long-press via contextmenu. Desktop: hold the left button — right
  // click is reserved, so attachContextMenuListener alone won't do there.
  if(IS_TOUCH_SUPPORTED) {
    attachContextMenuListener({
      element: button,
      callback: onLongPress,
      listenerSetter: input.listenerSetter
    });
  } else {
    let pressTimer = 0;
    const clearPressTimer = () => {
      if(pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = 0;
      }
    };

    input.listenerSetter.add(button)('mousedown', (e: MouseEvent) => {
      if(e.button !== 0) return;
      clearPressTimer();
      pressTimer = window.setTimeout(() => {
        pressTimer = 0;
        onLongPress();
      }, LONG_PRESS_MS);
    });
    input.listenerSetter.add(button)('mouseup', clearPressTimer);
    input.listenerSetter.add(button)('mouseleave', clearPressTimer);
  }

  attachClickEvent(button, () => {
    if(longPressed) {
      longPressed = false;
      return;
    }

    translateAndSend(input);
  }, {listenerSetter: input.listenerSetter});

  input.btnSendContainer.append(button);

  // "Enter translates": capture phase on the composer container runs before
  // any listener on the editor itself, whichever order core registers its
  // own Enter-to-send in, so stopping the event here keeps core from sending
  // the untranslated text.
  input.listenerSetter.add(input.chatInput)('keydown', (e: KeyboardEvent) => {
    if(!aiTranslateSettings.get('enterTranslates') || !isSendShortcutPressed(e)) return;
    if(!(e.target instanceof Node) || !input.messageInput?.contains(e.target)) return;
    cancelEvent(e);
    e.stopImmediatePropagation();
    translateAndSend(input);
  }, {capture: true});
}

function showIndicator(input: ChatInput, state: InputParts) {
  if(!state.indicator) {
    const indicator = state.indicator = document.createElement('div');
    indicator.className = 'translating-indicator';
    indicator.append('Translating');
    const dots = document.createElement('span');
    dots.className = 'translating-dots';
    dots.append(...[0, 1, 2].map(() => Object.assign(document.createElement('span'), {textContent: '.'})));
    indicator.append(dots);
  }

  input.inputMessageContainer.append(state.indicator);
}

function syncButton(input: ChatInput) {
  const state = parts.get(input);
  if(!state || state.busy) return;
  state.button.classList.toggle('hide', input.isInputEmpty() || !!input.editMsgId);
}

function errorMessage(err: Error) {
  switch(err?.message) {
    case 'NO_API_KEY': return 'Configure an API key in Translate Settings';
    case 'EMPTY_RESPONSE': return 'Translation returned empty result';
    default: return `Translation failed: ${err?.message}`;
  }
}

export async function translateAndSend(input: ChatInput) {
  const state = parts.get(input);
  if(state?.busy) return;

  const {value} = getRichValueWithCaret(input.messageInput, true, false);
  const text = value.trim();
  if(!text) return;

  const settings = {...aiTranslateSettings.values};
  if(!settings.apiKey || !settings.targetLanguage) {
    confirmationPopup({
      titleLangKey: 'Translate' as any,
      description: 'OpenRouter is not configured. Configure it in Translate Settings to use AI translation.',
      button: {langKey: 'Settings'}
    }).then(() => openSettingsTab(AiTranslateSettingsTab), () => {});
    return;
  }

  // Captured up front so switching chats mid-translation can't send the
  // result into the wrong conversation.
  const targetPeerId = input.chat.peerId;

  if(state) state.busy = true;
  input.chatInput.classList.add('is-locked');
  state?.button.classList.add('hide');
  input.btnSend.classList.add('hide');

  if(state && !state.preloader) {
    state.preloader = input.createButtonIcon('none btn-preloader float show disable-hover', {noRipple: true});
    putPreloader(state.preloader, true);
    input.inputMessageContainer.parentElement.insertBefore(state.preloader, input.inputMessageContainer.nextSibling);
  }
  state?.preloader?.classList.remove('hide');
  blurActiveElement();

  try {
    // the editor owns its DOM, so clear it through core and overlay the indicator
    input.setInputValue('', false, false);
    if(state) showIndicator(input, state);

    const context = await gatherContext(input.managers, input.chat.peerId, input.chat.threadId, settings.contextCount);
    const translated = await translateText({
      text,
      targetLanguage: getLanguageName(settings.targetLanguage),
      context,
      settings
    });

    if(input.chat.peerId !== targetPeerId) {
      input.setInputValue(text, false, true);
      toastNew({langPackKey: 'Alert' as any, langPackArguments: ['Translation cancelled — switched chats']});
      return;
    }

    input.setInputValue(translated, false, true);
    if(settings.autoSend) {
      input.sendMessage();
    }
  } catch(err) {
    input.setInputValue(text, false, true);
    confirmationPopup({
      titleLangKey: 'Translate' as any,
      description: errorMessage(err as Error),
      button: {langKey: 'OK', isCancel: true}
    }).catch(() => {});
  } finally {
    if(state) state.busy = false;
    input.chatInput.classList.remove('is-locked');
    state?.preloader?.classList.add('hide');
    state?.indicator?.remove();
    input.btnSend.classList.remove('hide');
    syncButton(input);
    input.onUpdateSendBtn?.('send');
  }
}

/**
 * `proto` is ChatInput.prototype in the app; tests pass a stand-in class.
 */
export function attachToChatInput(ctx: PluginContext, proto: object) {
  // the send-button row is built inside constructPeerHelpers
  ctx.patch<ChatInput>(proto, 'constructPeerHelpers', {
    after: (input) => void constructButton(input)
  }, 'ChatInput.constructPeerHelpers');

  ctx.patch<ChatInput>(proto, 'updateSendBtn', {
    after: (input) => void syncButton(input)
  }, 'ChatInput.updateSendBtn');
}
