export default function i18nKey(key: string) {
  const span = document.createElement('span');
  span.dataset.key = key;
  return span;
}

export async function langPackWithKeys(
  importOriginal: () => Promise<typeof import('@lib/langPack')>,
  i18n: (key: string, args?: any[]) => HTMLElement = i18nKey
) {
  return {...await importOriginal(), i18n};
}
