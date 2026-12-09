import confirmationPopup from '@components/confirmationPopup';

/** A file just saved that reaches the network when opened from the disk (an SVG, a web page): a word about it. */
export default function warnOfSavedIpRevealing() {
  confirmationPopup({
    descriptionLangKey: 'Chat.File.QuickLook.Svg',
    button: {
      langKey: 'OK',
      isCancel: true
    }
  });
}
