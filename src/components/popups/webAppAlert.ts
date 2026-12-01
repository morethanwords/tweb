import type {TelegramWebViewEventMap} from '@types';
import type {LangPackKey} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import showPeerPopup, {PopupPeerOptions} from '@components/popups/peer';

type WebAppPopupButton = TelegramWebViewEventMap['web_app_open_popup']['buttons'][0];

const BUTTON_LANG_KEYS: {[type in WebAppPopupButton['type']]?: LangPackKey} = {
  cancel: 'Cancel',
  close: 'Close',
  ok: 'OK'
};

/**
 * The popup a Mini App opens with words of its own (`web_app_open_popup`). The words are the app's, so the popup is
 * headed by its bot, name and avatar, as the question asked before launching it is - the client's own questions are
 * headed by the client's name. A title of the app's choosing (it can say anything, the client's name too) opens the
 * text instead. Settles with the button pressed, or with none when closed otherwise; with nothing, unshown, when the
 * app is gone (`isGone`) by the time the bot's name is ready.
 */
export default async function showWebAppAlert(options: TelegramWebViewEventMap['web_app_open_popup'] & {
  botPeerId: PeerId,
  isGone?: () => boolean
}): Promise<{buttonId?: string}> {
  const {botPeerId, title, message, buttons} = options;
  const botTitle = await wrapPeerTitle({peerId: botPeerId});
  if(options.isGone?.()) {
    return;
  }

  const description = wrapEmojiText(message);
  if(title) {
    const b = document.createElement('b');
    b.dir = 'auto';
    b.append(wrapEmojiText(title));
    description.prepend(b, '\n\n');
  }

  return new Promise((resolve) => {
    let buttonId: string;
    showPeerPopup('popup-confirmation', {
      onClose: () => resolve(buttonId !== undefined ? {buttonId} : {}),
      peerId: botPeerId,
      title: botTitle,
      description,
      buttons: buttons.map(({type, text, id}) => {
        const langKey = BUTTON_LANG_KEYS[type];
        const button: PopupPeerOptions['buttons'][0] = {
          langKey,
          text: !langKey ? wrapEmojiText(text) : undefined,
          isCancel: true,
          isDanger: type === 'destructive',
          callback: () => {
            buttonId = id;
          }
        };

        return button;
      })
    });
  });
}
