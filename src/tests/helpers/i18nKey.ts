/**
 * `i18n` for a `vi.mock` of `@lib/langPack`: a span that carries the key of its text (`data-key`), to tell which text a
 * screen shows without the language pack
 */
export default function i18nKey(key: string) {
  const span = document.createElement('span');
  span.dataset.key = key;
  return span;
}

/** A `vi.mock` factory of `@lib/langPack` whose `i18n` is `i18n` (`i18nKey` unless given), the rest the real module */
export async function langPackWithKeys(
  importOriginal: () => Promise<typeof import('@lib/langPack')>,
  i18n: (key: string, args?: any[]) => HTMLElement = i18nKey
) {
  return {...await importOriginal(), i18n};
}
