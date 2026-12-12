import I18n from '@lib/langPack';
import lang from '@/lang';

export function applyLocalLangPack() {
  I18n.applyLangPack({_: 'langPackDifference', from_version: 0, version: 0, lang_code: undefined, strings: I18n.formatLocalStrings(lang)} as any);
}
