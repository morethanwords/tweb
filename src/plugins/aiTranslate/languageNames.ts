/** Languages offered in the quick picker, in display order. */
export const PICKER_LANGUAGES: {key: string, label: string}[] = [
  {key: 'zh-hans', label: 'Chinese (Simplified)'},
  {key: 'es', label: 'Spanish'},
  {key: 'fr', label: 'French'}
];

const LANGUAGE_NAMES: Record<string, string> = Object.fromEntries(
  PICKER_LANGUAGES.map(({key, label}) => [key, label])
);

let displayNames: Intl.DisplayNames;

/** English name of an ISO language code, for the model prompt. */
export function getLanguageName(iso2: string): string {
  if(LANGUAGE_NAMES[iso2]) {
    return LANGUAGE_NAMES[iso2];
  }

  try {
    displayNames ??= new Intl.DisplayNames(['en'], {type: 'language'});
    return displayNames.of(iso2) || iso2;
  } catch{
    return iso2;
  }
}
