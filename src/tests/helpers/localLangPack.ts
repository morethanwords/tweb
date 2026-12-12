import I18n, {type LangPackKey} from '@lib/langPack';
import lang from '@/lang';

export function applyLocalLangPack() {
  I18n.applyLangPack({_: 'langPackDifference', from_version: 0, version: 0, lang_code: undefined, strings: I18n.formatLocalStrings(lang)} as any);
}

/** The app's own English strings put where `i18n` reads them, and nothing else a pack's apply does. */
export function installLocalStrings() {
  for(const string of I18n.formatLocalStrings(lang)) {
    I18n.strings.set(string.key as LangPackKey, string);
  }
}
