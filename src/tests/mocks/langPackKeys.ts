// * `i18n` as a span that carries its key (`data-key`), the rest of the language pack as it is: import it before what
// * renders texts, to tell which one a screen shows
vi.mock('@lib/langPack', async(importOriginal) => (await import('@/tests/helpers/i18nKey')).langPackWithKeys(importOriginal));
