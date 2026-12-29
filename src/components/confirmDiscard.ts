import confirmationPopup from '@components/confirmationPopup';
import type {LangPackKey} from '@lib/langPack';

/** Asked by a popup about to close over what was typed in it; rejects when the person stays. */
export default function confirmDiscard(titleLangKey: LangPackKey, descriptionLangKey: LangPackKey) {
  return confirmationPopup({
    titleLangKey,
    descriptionLangKey,
    button: {
      langKey: 'Discard',
      isDanger: true
    }
  });
}
