import showPickUserPopup from '@components/popups/pickUser';
import showSendGiftPopup from '@components/popups/sendGift';

type PickUserOptions = Parameters<typeof showPickUserPopup>[0];

export default function showSendGiftPicker(options?: Partial<PickUserOptions>) {
  return showPickUserPopup({
    titleLangKey: 'SendGiftTo',
    placeholder: 'Chat.Menu.SendGift',
    selfPresence: 'SendGiftSelfCaption',
    meAsSaved: false,
    filterPeerTypeBy: ['isRegularUser', 'isBroadcast'],
    onSelect: ([{peerId}]) => {
      showSendGiftPopup({peerId});
    },
    ...options
  });
}
