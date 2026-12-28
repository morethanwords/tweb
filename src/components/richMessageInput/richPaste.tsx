import {createRoot} from 'solid-js';
import type {MessageEntity} from '@layer';
import type {ChatInputEditor, ChatInputTextPaste} from '@components/chat/inputEditor/types';
import {pastedMarkdownOffer} from '@components/chat/inputEditor/markdownPaste';
import showChatToast, {shownChatToast} from '@components/chat/chatToast';
import createStatusRegion from '@helpers/dom/createStatusRegion';
import captureInputContent from '@components/chat/inputEditor/captureInputContent';
import normalizeLineBreaks from '@helpers/string/normalizeLineBreaks';
import A11yButton from '@components/a11yButton';
import Modes from '@config/modes';
import anchorCallback from '@helpers/dom/anchorCallback';
import {i18n, type LangPackKey} from '@lib/langPack';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {useAppSettings} from '@stores/appSettings';

// tdesktop's: a toast stays 9 s, and a field offers formatting once in 30 s at most
const TOAST_DURATION = 9000;
const OFFER_INTERVAL = 30000;
const lastOffers = new WeakMap<HTMLElement, number>();
// a toast of a paste, which the next paste's replaces: any other chat toast is not given way to (a paid message's,
// whose Undo cancels a payment)
let pasteToastHide: (() => void) | undefined;
let pasteToastCheck: (() => void) | undefined;
// the chat's toasts are drawn outside any live region: this one's words go to one that stays, as `toast()` has it
let announcement: HTMLElement;

export type RichPasteContext = {
  editor: ChatInputEditor,
  input: HTMLElement,
  /** The field is still in the chat it was pasted in. */
  isCurrent: () => boolean,
  currentEditor: () => ChatInputEditor,
  /** The field holds only a plain message where a rich one takes Premium, and is not editing a message. */
  canOffer: boolean
};

const isOfferTurn = (input: HTMLElement) => Date.now() - (lastOffers.get(input) ?? -OFFER_INTERVAL) >= OFFER_INTERVAL;

/** For a change of the field no `input` event tells of: it is cleared as its message is sent */
export const hideStalePasteToast = () => pasteToastCheck?.();

/**
 * Text pasted into the composer, once it is in: a toast to take back the Markdown formatting it went in with, or to
 * offer what the plain text could have had, as tdesktop's editor and message field show them.
 */
export default function onRichMessageInputTextPaste(
  {id, text, message, markdown}: ChatInputTextPaste,
  {editor, input, isCurrent, currentEditor, canOffer}: RichPasteContext
) {
  const shown = shownChatToast();
  if(shown && shown !== pasteToastHide) return;
  const [appSettings, setAppSettings] = useAppSettings();
  let title: LangPackKey, description: HTMLElement, button: LangPackKey, action: () => void, icon: Icon | undefined;
  // the actions act only while the field is as the paste left it: the paste is the last step of Undo then
  const contentIsCurrent = captureInputContent(input, editor);
  const isPasteKept = () => isCurrent() && contentIsCurrent(currentEditor());
  const replacePaste = (text: string, entities?: MessageEntity[]) => {
    if(isPasteKept()) editor.asUserInput(() => editor.replaceLastPaste(id, text, entities));
  };

  if(markdown) {
    title = 'RichPaste.PastedWithMarkdown';
    description = i18n('RichPaste.PasteAsPlainText');
    button = 'Undo';
    action = () => replacePaste(normalizeLineBreaks(text));
  } else {
    if(!canOffer || !isOfferTurn(input)) return;
    const offer = pastedMarkdownOffer(text, message);
    if(!offer || (offer.offer === 'premium' && appSettings.seenTooltips?.richPaste)) return;
    lastOffers.set(input, Date.now());
    title = 'RichPaste.PastedAsPlainText';
    if(offer.offer === 'field') {
      description = i18n('RichPaste.ApplyMarkdown');
      button = 'Apply';
      action = () => replacePaste(offer.text, offer.entities);
    } else {
      icon = 'premium_badge';
      const link = anchorCallback(() => {
        hide();
        hotReloadGuard.showPremiumPopup({feature: 'rich_formatting'});
      });
      link.append(i18n('RichMessage.SubscribeToPremium'));
      if(!Modes.a11y) link.tabIndex = -1;
      description = i18n('RichPaste.Premium', [link]);
      // tdesktop's button there is the archive hint's
      button = 'ArchiveFeatureDetails.Button';
      action = () => setAppSettings('seenTooltips', 'richPaste', true);
    }
  }

  let hide: () => void;
  // it goes with the next change of the field, as tdesktop's does
  const onInput = () => {
    if(!isPasteKept()) hide();
  };
  input.addEventListener('input', onInput);
  const titleElement = i18n(title);
  if(!announcement) {
    announcement = createStatusRegion();
    document.body.append(announcement);
  }
  announcement.textContent = titleElement.textContent + '. ' + description.textContent;
  createRoot((dispose) => {
    hide = showChatToast({
      icon,
      title: titleElement,
      textElement: description,
      rightElement: (
        <A11yButton class="btn chat-toast-button" role="button" onClick={() => {
          hide();
          action();
        }}>
          {i18n(button)}
        </A11yButton>
      ),
      // over the expanded editor, which the sliding one goes under
      animation: 'fade',
      duration: TOAST_DURATION,
      onHide: () => {
        if(pasteToastHide === own) {
          pasteToastHide = pasteToastCheck = undefined;
          announcement.textContent = '';
        }
        input.removeEventListener('input', onInput);
        dispose();
      }
    }).hide;
    const own = pasteToastHide = shownChatToast();
    pasteToastCheck = onInput;
  });
}
