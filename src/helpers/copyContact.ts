import {toastNew} from '@components/toast';
import {copyTextToClipboard} from '@helpers/clipboard';


export const T_ME = 'https://t.me/';

export function copyUsername(username: string) {
  copyTextToClipboard('@' + username);
  toastNew({langPackKey: 'UsernameCopied'});
}

export function copyTmeLink(path: string) {
  copyTextToClipboard(T_ME + path);
  toastNew({langPackKey: 'LinkCopied'});
}

/** Without the spaces it is shown with, so it pastes as one number. */
export function copyPhoneNumber(phone: string) {
  copyTextToClipboard(phone.replace(/\s/g, ''));
  toastNew({langPackKey: 'PhoneCopied'});
}

export function copyPeerId(id: string) {
  copyTextToClipboard(id);
  toastNew({langPackKey: 'IdCopied'});
}
