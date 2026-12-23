import type {MyMessage} from '@appManagers/appMessagesManager';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';
import {ButtonMenuItemOptions, setButtonMenuItemLoading} from '@components/buttonMenu';
import {toastNew} from '@components/toast';
import copyMediaToClipboard, {canCopyVideoFrameToClipboard, copyVideoFrameToClipboard, CopyableMedia} from '@helpers/copyMediaToClipboard';
import contextMenuController from '@helpers/contextMenuController';

export default function copyMessageMediaWithFeedback(options: {
  message?: MyMessage,
  media?: CopyableMedia,
  button: ButtonMenuItemOptions,
  index?: number,
  video?: HTMLVideoElement,
  cleanup?: () => void
}) {
  const {message, button, index, cleanup} = options;
  const media = options.media ?? getMediaFromMessage(message, true, index);
  const buttonElement = button.element;
  setButtonMenuItemLoading(button, true, buttonElement);

  const copied = canCopyVideoFrameToClipboard(media) ?
    copyVideoFrameToClipboard(options.video) :
    copyMediaToClipboard(media);
  copied.then(() => {
    toastNew({langPackKey: 'MediaCopied'});
    if(buttonElement?.closest('.btn-menu')?.classList.contains('active')) {
      contextMenuController.close();
    }
  }).catch((error) => {
    console.error('media copy failed', error);
    toastNew({langPackKey: 'MediaCopyFailed'});
  }).finally(() => {
    cleanup?.();
    setButtonMenuItemLoading(button, false, buttonElement);
  });
}
