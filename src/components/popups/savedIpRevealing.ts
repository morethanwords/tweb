import confirmationPopup from '@components/confirmationPopup';

export default function warnOfSavedIpRevealing() {
  confirmationPopup({
    descriptionLangKey: 'Chat.File.QuickLook.Svg',
    button: {
      langKey: 'OK',
      isCancel: true
    }
  });
}
