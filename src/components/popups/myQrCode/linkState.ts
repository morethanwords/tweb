import {createMemo, createSignal, onCleanup} from 'solid-js';
import {User} from '@layer';
import {AppManagers} from '@lib/managers';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {buildTelegramUserQrUrl} from '@helpers/qrCode/paintQrCode';
import {Caption} from '@components/popups/myQrCode/caption';
import {createCountdown} from '@components/popups/myQrCode/countdown';
import createFeeCode from '@components/popups/myQrCode/feeCode';
import {buildPhoneUrl, chooseOwnLink, linkCaption, OwnLinkKind} from '@components/popups/myQrCode/link';

const RETRY_MS = 5000;

export default function createQrLink(options: {
  managers: AppManagers,
  peer: User.user,
  enabled: boolean
}) {
  const {managers, peer, enabled} = options;

  const username = enabled ? getPeerActiveUsernames(peer)[0] : undefined;
  const [kind, setKind] = createSignal<OwnLinkKind | undefined>(username ? 'username' : undefined);
  const [contact, setContact] = createSignal<{url: string, expires: number}>();
  const temporaryOnly = () => kind() === 'contact';

  let retryTimer: number, disposed = false;
  onCleanup(() => {
    disposed = true;
    clearTimeout(retryTimer);
  });

  const exportContact = async() => {
    try {
      const token = await managers.appUsersManager.exportContactToken();
      setContact({url: token.url, expires: token.expires});
      return true;
    } catch{
      if(!disposed) retryTimer = window.setTimeout(exportContact, RETRY_MS);
      return false;
    }
  };

  if(enabled && !username) {
    (async() => {
      let chosen: OwnLinkKind = 'contact';
      try {
        const [phoneRules, addedByPhoneRules] = await Promise.all([
          managers.appPrivacyManager.getPrivacy('inputPrivacyKeyPhoneNumber'),
          managers.appPrivacyManager.getPrivacy('inputPrivacyKeyAddedByPhone')
        ]);
        chosen = chooseOwnLink({phone: peer.phone, phoneRules, addedByPhoneRules});
      } catch{}

      if(chosen === 'contact') await exportContact();
      setKind(chosen);
    })();
  }

  const contactExpires = () => kind() === 'contact' ? contact()?.expires : undefined;
  const left = createCountdown(contactExpires, () => { exportContact(); });

  const fee = createFeeCode({managers, enabled, temporaryOnly, decided: () => kind() !== undefined});

  const plainUrl = createMemo(() => {
    switch(kind()) {
      case 'username': return buildTelegramUserQrUrl(username);
      case 'phone': return buildPhoneUrl(peer.phone ?? '');
      case 'contact': return contact()?.url ?? '';
      default: return '';
    }
  });

  const url = createMemo(() => fee.urlFor(plainUrl()));

  const caption = createMemo<Caption | undefined>(() => {
    switch(kind()) {
      case 'username': return linkCaption('username', username);
      case 'phone': return linkCaption('phone', peer.phone);
    }
  });

  return {
    enabled,
    kind,
    fee,
    url,
    plainUrl,
    left,
    caption,
    expires: () => {
      const ends = [contactExpires(), fee.expires()].filter((end) => end !== undefined);
      return ends.length ? Math.min(...ends) : undefined;
    }
  };
}
