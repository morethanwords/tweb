import {InputFieldEmoji} from '@components/inputFieldEmoji';
import {useAppConfig} from '@stores/appState';

export default function createContactNoteField(name: string) {
  return new InputFieldEmoji({
    label: 'ContactNoteRow',
    name,
    maxLength: useAppConfig().contact_note_length_limit ?? 128,
    withLinebreaks: true
  });
}
