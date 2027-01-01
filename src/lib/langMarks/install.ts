import type {I18n, LangPackKey} from '@lib/langPack';
import type {LangPackDifference, LangPackString} from '@layer';
import rootScope from '@lib/rootScope';
import {stripMarks, type PluralForm} from '@lib/langMarks/codec';
import scan, {type Occurrence} from '@lib/langMarks/scan';

export type LangMarksPack = {
  lang_code: string,
  rtl?: boolean,
  strings: Record<string, string | Partial<Record<PluralForm, string>>>
};

export type LangMarksApi = {
  // * resolves once a pack has been applied (in the popup sandbox too, which applies its own) and the scanner is here
  ready: Promise<void>,
  scan(root?: ParentNode): Occurrence[],
  lookup(root?: ParentNode): Occurrence[],
  /** The elements of `selectors`, in their order; one inside an earlier one is left out */
  roots(selectors: string[]): Element[],
  strip(s: string): string,
  applyPack(pack: LangMarksPack): Promise<void>
};

function toLangPackString(key: string, value: LangMarksPack['strings'][string]): LangPackString {
  if(typeof(value) === 'string') {
    return {_: 'langPackString', key, value};
  }

  const string: LangPackString.langPackStringPluralized = {
    _: 'langPackStringPluralized',
    key,
    other_value: value.other ?? Object.values(value)[0] ?? ''
  };
  for(const form in value) {
    // @ts-ignore
    string[form + '_value'] = value[form as PluralForm];
  }

  return string;
}

export default function install(i18n: typeof I18n): Promise<LangPackDifference | undefined> {
  const ready = i18n.getLastAppliedLangCode() ? Promise.resolve() : new Promise<void>((resolve) => {
    rootScope.addEventListener('language_apply', () => resolve(), {once: true});
  });

  // * the page goes on applying packs (the dev server's edit of the local strings, a kept pack another way), which would
  // * put English back under the screens: the pack given here wins again. Told by its strings, every one the one shown,
  // * not by the language code: a pseudo-English pack shares 'en' with the kept one
  let pinned: LangPackDifference, shown: Map<string, LangPackString>;
  const pin = (langPack: LangPackDifference) => {
    pinned = langPack;
    shown = new Map(langPack.strings.map((string) => [string.key, string]));
    return langPack;
  };
  const applyPinned = () => i18n.applyPagePack(pinned);
  const reapply = () => {
    if(!pinned || [...shown].every(([key, string]) => i18n.strings.get(key as LangPackKey) === string)) return;
    applyPinned();
  };
  rootScope.addEventListener('language_apply', reapply);

  // * the local English goes under the pack, as a server pack goes over it (getLangPackAndApply): what the pack lacks
  // * shows in English, and a right-to-left pack isolates it
  const toLangPack = async(pack: LangMarksPack): Promise<LangPackDifference> => {
    const local = await i18n.loadLocalLangPack();
    const strings: LangPackString[] = [...local.strings];
    for(const key in pack.strings) {
      strings.push(toLangPackString(key, pack.strings[key]));
    }

    return {
      ...local,
      lang_code: pack.lang_code,
      strings,
      rtl: pack.rtl
    };
  };

  const applyPack = async(pack: LangMarksPack) => {
    pin(await toLangPack(pack));
    i18n.setLangMarksPack(Promise.resolve(pinned));
    applyPinned();
  };

  const api: LangMarksApi = {
    ready,
    scan,
    lookup: (root) => scan(root, false),
    roots: (selectors) => {
      const taken: Element[] = [];
      for(const element of selectors.flatMap((selector) => [...document.querySelectorAll(selector)])) {
        if(!taken.some((outer) => outer.contains(element))) taken.push(element);
      }
      return taken;
    },
    strip: stripMarks,
    applyPack
  };
  (window as any).__langMarks = api;

  // * a pack the runner put on the page before its scripts: the start loads it as it would a kept language
  const startPack: LangMarksPack = (window as any).__langMarksStartPack;
  if(!startPack) return Promise.resolve(undefined);
  return toLangPack(startPack).then(pin);
}
