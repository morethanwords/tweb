import type lang from '@/lang';
import type langSign from '@/langSign';
import langPackLocalVersion from '@/langPackLocalVersion';
import type {StateSettings} from '@config/state';
import {IS_BETA, IS_PREVIEW, MOUNT_CLASS_TO} from '@config/debug';
import Modes from '@config/modes';
import {HelpCountry, LangPackDifference, LangPackString} from '@layer';
import App from '@config/app';
import rootScope from '@lib/rootScope';
import {IS_MOBILE} from '@environment/userAgent';
import deepEqual from '@helpers/object/deepEqual';
import safeAssign from '@helpers/object/safeAssign';
import replaceNonNumber from '@helpers/string/replaceNonNumber';
import capitalizeFirstLetter from '@helpers/string/capitalizeFirstLetter';
import matchUrlProtocol from '@lib/richTextProcessor/matchUrlProtocol';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';
import {setDirection} from '@helpers/dom/setInnerHTML';
import wrapLeftToRight from '@helpers/dom/wrapLeftToRight';
import setBlankToAnchor from '@lib/richTextProcessor/setBlankToAnchor';
import {createSignal} from 'solid-js';
import commonStateStorage from '@lib/commonStateStorage';
import Icon from '@components/icon';
import currencyStarIcon from '@components/currencyStarIcon';
import whenIdle from '@helpers/schedulers/whenIdle';
import {getAppWindow} from '@helpers/appWindow';
import {isUnmarkedKey, markParts, markString} from '@lib/langMarks/codec';

export const langPack: {[actionType: string]: LangPackKey} = {
  'messageActionChatCreate': 'ActionCreateGroup',
  'messageActionChatCreateYou': 'ActionYouCreateGroup',
  'messageActionChatEditTitle': 'ActionChangedTitle',
  'messageActionChatEditPhoto': 'ActionChangedPhoto',
  'messageActionChatEditVideo': 'ActionChangedVideo',
  'messageActionChatDeletePhoto': 'ActionRemovedPhoto',
  'messageActionChatReturn': 'ActionAddUserSelf',
  'messageActionChatReturnYou': 'ActionAddUserSelfYou',
  'messageActionChatJoined': 'ActionAddUserSelfMega',
  'messageActionChatJoinedYou': 'ChannelMegaJoined',
  'messageActionChatAddUser': 'ActionAddUser',
  'messageActionChatAddUsers': 'ActionAddUser',
  'messageActionChatLeave': 'ActionLeftUser',
  'messageActionChatLeaveYou': 'YouLeft',
  'messageActionChatDeleteUser': 'ActionKickUser',
  'messageActionChatJoinedByLink': 'ActionInviteUser',
  'messageActionPinMessage': 'Chat.Service.Group.UpdatedPinnedMessage',
  'messageActionContactSignUp': 'Chat.Service.PeerJoinedTelegram',
  'messageActionChannelCreate': 'ActionCreateChannel',
  'messageActionChannelEditTitle': 'Chat.Service.Channel.UpdatedTitle',
  'messageActionChannelEditPhoto': 'Chat.Service.Channel.UpdatedPhoto',
  'messageActionChannelEditVideo': 'Chat.Service.Channel.UpdatedVideo',
  'messageActionChannelDeletePhoto': 'Chat.Service.Channel.RemovedPhoto',
  'messageActionHistoryClear': 'HistoryCleared',
  'messageActionDiscussionStarted': 'DiscussionStarted',
  'messageActionChannelJoined': 'ChannelJoined',

  'messageActionChannelMigrateFrom': 'ActionMigrateFromGroup',
  'messageActionChatMigrateTo': 'ActionMigrateFromGroup',

  'messageActionPhoneCall.video_in_ok': 'ChatList.Service.VideoCall.incoming',
  'messageActionPhoneCall.video_out_ok': 'ChatList.Service.VideoCall.outgoing',
  'messageActionPhoneCall.video_missed': 'ChatList.Service.VideoCall.Missed',
  'messageActionPhoneCall.video_cancelled': 'ChatList.Service.VideoCall.Cancelled',
  'messageActionPhoneCall.in_ok': 'ChatList.Service.Call.incoming',
  'messageActionPhoneCall.out_ok': 'ChatList.Service.Call.outgoing',
  'messageActionPhoneCall.missed': 'ChatList.Service.Call.Missed',
  'messageActionPhoneCall.cancelled': 'ChatList.Service.Call.Cancelled',

  'messageActionGroupCall.started': 'Chat.Service.VoiceChatStarted.Channel',
  'messageActionGroupCall.started_by': 'Chat.Service.VoiceChatStarted',
  'messageActionGroupCall.started_byYou': 'Chat.Service.VoiceChatStartedYou',
  'messageActionGroupCall.ended': 'Chat.Service.VoiceChatFinished.Channel',
  'messageActionGroupCall.ended_by': 'Chat.Service.VoiceChatFinished',
  'messageActionGroupCall.ended_byYou': 'Chat.Service.VoiceChatFinishedYou',

  'messageActionBotAllowed': 'Chat.Service.BotPermissionAllowed'
};

export type LangPackKey = keyof typeof lang | keyof typeof langSign;

// base codes of right-to-left languages, for a pack the server has not said that of (stored before `rtl` was kept, or an unknown code). A regional or custom pack (`fa-af`, `ar-raw`) goes by the part before the dash
const RTL_LANG_CODES = new Set(['ar', 'arc', 'ckb', 'dv', 'fa', 'he', 'iw', 'ps', 'sd', 'ug', 'ur', 'yi']);

export function isRTLLangCode(langCode: string) {
  return !!langCode && RTL_LANG_CODES.has(langCode.split('-', 1)[0].toLowerCase());
}

export type FormatterArgument = string | number | Node | FormatterArgument[];
export type FormatterArguments = FormatterArgument[];

export const UNSUPPORTED_LANG_PACK_KEY: LangPackKey = IS_MOBILE ? 'Message.Unsupported.Mobile' : 'Message.Unsupported.Desktop';
// a branch's strings are not on the server yet
const IS_UNRELEASED = IS_BETA || IS_PREVIEW;
const LANG_MARKS = (import.meta.env.DEV || import.meta.env.VITE_PREVIEW || import.meta.env.VITE_E2E) && Modes.langMarks;

export type LocalLangPackString = LangPackString & {local?: true};

// Chromium's ICU carries date names only for its own interface languages (measured in Chromium 149; Firefox and Safari
// carry all of these). A formatter of another language either falls back to the browser's language (ky, ps, si, ckb,
// ku, be, tg…: "May 31, 8:00 PM" inside a Kyrgyz sentence) or claims the language with ICU's root data (pa, kk, uz,
// az: "M05 31"). Such a language borrows the dates of one its readers also read, of its region or script, with the
// same hour cycle - tdesktop and Telegram for iOS do not depend on the platform's locale either, they take month
// names from their packs, which the web pack has none of.
const FALLBACKS: {[langCode: string]: string} = {
  az: 'tr',
  be: 'ru',
  ckb: 'ar-IQ',
  kk: 'ru',
  ku: 'tr',
  ky: 'ru',
  pa: 'en-IN',
  ps: 'fa-AF',
  si: 'en-GB',
  tg: 'ru',
  tk: 'ru',
  uz: 'ru'
};

// What a language's dates need beyond its data, in its own locale and in its fallback alike. ps and ckb default to
// Eastern Arabic digits (ps also to the solar Hijri calendar), while their packs and every count the app writes use
// 0-9, and the date picker's grid is Gregorian; Telegram's apps print dates in 0-9 and Gregorian too. fa keeps its
// own digits and calendar, as shipped.
const LOCALE_OPTIONS: {[langCode: string]: Intl.LocaleOptions} = {
  ckb: {numberingSystem: 'latn'},
  ps: {calendar: 'gregory', numberingSystem: 'latn'}
};

function hasDateNames(locale: string) {
  try {
    return !!Intl.DateTimeFormat.supportedLocalesOf(locale).length &&
      // root data names a month by its number
      !/^M\d+$/.test(new Intl.DateTimeFormat(locale, {month: 'long'}).format(new Date(2024, 4, 15)));
  } catch{
    return false;
  }
}

/** The locale to format dates and names in for the language `langCode`: itself where the browser has its data */
export function resolveIntlLocale(langCode: string) {
  const baseLangCode = langCode.split('-')[0];
  const fallback = FALLBACKS[baseLangCode];
  // * the whole tag: Chromium has uz-Cyrl's names, though not uz's
  const locale = !fallback || hasDateNames(langCode) || !hasDateNames(fallback) ? langCode : fallback;
  const options = LOCALE_OPTIONS[baseLangCode];
  if(!options) {
    return locale;
  }

  try {
    return new Intl.Locale(locale, options).toString();
  } catch{
    return locale;
  }
}

namespace I18n {
  export const strings: Map<LangPackKey, LangPackString> = new Map();
  // * keys a right-to-left pack leaves to the English stand-in: that text reads left to right
  export const untranslatedKeys: Set<LangPackKey> = new Set();
  export const countriesList: HelpCountry[] = [];
  let pluralRules: Intl.PluralRules;

  let cacheLangPackPromise: Promise<LangPackDifference> | undefined;
  let lastRequestedLangCode: string;
  let lastRequestedNormalizedLangCode: string;
  // * dates go in this locale, not the language's code: plurals stay the pack's
  let intlLocale: string;
  let lastAppliedLangCode: string;
  let timeFormat: StateSettings['timeFormat'];
  // a signal so what JS lays out (icons, menus, transitions) follows a language switched on the fly; outside a reactive scope read it untracked through `getIsRTL()`
  export const [isRTL, setIsRTL] = createSignal(false);

  export function getLastRequestedLangCode() { return lastRequestedLangCode; }
  export function getLastRequestedNormalizedLangCode() { return lastRequestedNormalizedLangCode; }
  export function getLastAppliedLangCode() { return lastAppliedLangCode; }
  export function getTimeFormat() { return timeFormat; }
  export function getIsRTL() { return isRTL(); }

  export const [langCodeNormalized, setLangCodeNormalized] = createSignal<TranslatableLanguageISO>();

  let localVersion = langPackLocalVersion;
  const localStrings: {lang?: typeof import('@/lang'), langSign?: typeof import('@/langSign')} = {};
  export function getLocalVersion() { return localVersion; }

  function importLocalStrings() {
    return Promise.all([localStrings.lang ?? import('../lang'), localStrings.langSign ?? import('../langSign')]);
  }

  let forcedRTL: boolean | undefined = Modes.rtl || undefined;
  let languageRTL: boolean;
  const isEffectiveRTL = () => forcedRTL ?? languageRTL ?? false;

  export function forceRTL(rtl: boolean | undefined) {
    forcedRTL = rtl;
    applyDirection(lastRequestedLangCode, languageRTL);
  }

  export function applyDirection(langCode: string, rtl = isRTLLangCode(langCode)) {
    languageRTL = rtl;
    rtl = isEffectiveRTL();
    setIsRTL(rtl);

    if(typeof(document) === 'undefined') {
      return;
    }

    const root = document.documentElement;
    root.dir = rtl ? 'rtl' : 'ltr';
    root.classList.toggle('is-rtl', rtl);
    if(langCode) root.lang = langCode;
  }

  // * also what applies a pack of the page's own (@lib/langMarks), which no storage or server knows of
  export function setLangCode(langCode: string) {
    lastRequestedLangCode = langCode;
    lastRequestedNormalizedLangCode = langCode.split('-')[0];
    intlLocale = resolveIntlLocale(lastRequestedNormalizedLangCode);
    setLangCodeNormalized(lastRequestedNormalizedLangCode.split('-')[0] as any);
  }

  // * a pack of the page's own (@lib/langMarks), handed to it before it started: it is shown in place of the kept one and
  // * of any other asked for, and it stays the page's — never kept (saveLangPack), never told to the other tabs and the
  // * workers (`language_change`), never updated from the server: the stored pack is not it
  let langMarksPack: Promise<LangPackDifference | undefined>;
  export function setLangMarksPack(pack: typeof langMarksPack) {
    langMarksPack = pack;
  }

  export function applyPagePack(pack: LangPackDifference) {
    setLangCode(pack.lang_code);
    applyLangPack(pack, true);
  }

  function orPagePack(other: () => Promise<LangPackDifference>) {
    if(!(LANG_MARKS && langMarksPack)) return other();
    return langMarksPack.then((pagePack) => {
      if(!pagePack) return other();
      applyPagePack(pagePack);
      return pagePack;
    });
  }

  export function getCacheLangPack(dontLoadLocal: true): Promise<LangPackDifference | undefined>;
  export function getCacheLangPack(dontLoadLocal?: false): Promise<LangPackDifference>;
  export function getCacheLangPack(dontLoadLocal?: boolean): Promise<LangPackDifference | undefined>;
  export function getCacheLangPack(dontLoadLocal?: boolean): Promise<LangPackDifference | undefined> {
    return Promise.all([
      commonStateStorage.get('langPack').then((langPack) => langPack || (dontLoadLocal ? undefined : loadLocalLangPack())),
      polyfillPromise
    ]).then(async([langPack]) => {
      // The saved pack may be of another branch served from this address: the build's own strings replace that one's every
      // time (a build made without the dev server keeps the local version).
      if(IS_UNRELEASED && langPack) {
        const local = await importLocalStrings();
        const translated = langPack.strings.filter((string) => !(string as LocalLangPackString).local);
        langPack.strings = localFallbacks(local).concat(translated);
        langPack.localVersion = localVersion;
      }

      return langPack;
    });
  }

  export function getCacheLangPackAndApply() {
    return orPagePack(getStoredLangPackAndApply);
  }

  function getStoredLangPackAndApply() {
    return cacheLangPackPromise ||= getCacheLangPack(true).then(async(langPack) => {
      if(!langPack) {
        langPack = await loadLocalLangPack();
        langPack = await saveLangPack(langPack, false);
      }

      setLangCode(langPack.lang_code);
      applyLangPack(langPack);
      return langPack;
    }).finally(() => {
      cacheLangPackPromise = undefined;
    });
  }

  export function setTimeFormat(
    format: StateSettings['timeFormat'],
    haveToUpdate = !!timeFormat && timeFormat !== format
  ) {
    if(timeFormat !== format) {
      // * drop formatters minted before the first call too — they carry no -u-hc- and would outlive it
      cachedDateTimeFormats.clear();
    }

    timeFormat = format;

    if(haveToUpdate) {
      const elements = Array.from(document.querySelectorAll(`.i18n`)) as HTMLElement[];
      elements.forEach((element) => {
        const instance = weakMap.get(element);

        if(instance instanceof IntlDateElement) {
          instance.update();
        }
      });
    }
  }

  export function loadLocalLangPack() {
    const defaultCode = App.langPackCode;
    return Promise.all([
      importLocalStrings(),
      import('../countries')
    ]).then(([modules, countries]) => {
      const langPack: LangPackDifference = {
        _: 'langPackDifference',
        from_version: 0,
        lang_code: defaultCode,
        strings: localFallbacks(modules),
        version: App.langPackVersion,
        countries: countries.default,
        localVersion
      };
      return langPack;
    });
  }

  export function loadLangPack(langCode: string, web?: boolean, ignoreCache?: boolean) {
    web = true;
    return Promise.all([
      rootScope.managers.appLangPackManager.getLangPack(langCode, web ? 'web' : App.langPack, ignoreCache),
      !web ? rootScope.managers.appLangPackManager.getLangPack(langCode, 'android', ignoreCache) : undefined,
      importLocalStrings(),
      rootScope.managers.appLangPackManager.getCountriesList(langCode, ignoreCache),
      polyfillPromise,
      rootScope.managers.appLangPackManager.getLanguage(langCode, web ? 'web' : App.langPack).catch((): undefined => undefined)
    ]);
  }

  export function getStrings(langCode: string, strings: string[]) {
    return rootScope.managers.appLangPackManager.getStrings(langCode, strings);
  }

  export function formatLocalStrings(strings: any, pushTo: LangPackString[] = []) {
    for(const i in strings) {
      // @ts-ignore
      const v = strings[i];
      if(typeof(v) === 'string') {
        pushTo.push({
          _: 'langPackString',
          key: i,
          value: v
        });
      } else {
        pushTo.push({
          _: 'langPackStringPluralized',
          key: i,
          ...v
        });
      }
    }

    return pushTo;
  }

  function localFallbacks(modules: Awaited<ReturnType<typeof importLocalStrings>>) {
    const strings: LocalLangPackString[] = [];
    for(const module of modules) formatLocalStrings(module.default, strings);
    for(const string of strings) string.local = true;
    return strings;
  }

  export function getLangPackAndApply(langCode: string, web?: boolean, ignoreCache?: boolean) {
    return orPagePack(() => getLangPackFromServerAndApply(langCode, web, ignoreCache));
  }

  function getLangPackFromServerAndApply(langCode: string, web?: boolean, ignoreCache?: boolean) {
    setLangCode(langCode);
    return loadLangPack(langCode, web, ignoreCache).catch((err) => {
      // * roll back to the language shown, so date formatters aren't built from a language that was never applied - not
      // * to the one picked before, whose pack, come meanwhile, was dropped as no longer the one asked for
      if(lastAppliedLangCode && lastRequestedLangCode === langCode) {
        setLangCode(lastAppliedLangCode);
      }

      throw err;
    }).then(([langPack1, langPack2, modules, countries, _, language]) => {
      const local = localFallbacks(modules);
      const translated = langPack1.strings.concat(langPack2?.strings || []);
      langPack1.strings = local.concat(translated);
      langPack1.countries = countries;
      langPack1.localVersion = localVersion;
      if(language) langPack1.rtl = !!language.pFlags.rtl;
      // * the pack of a language another one was picked after is neither kept nor applied: kept, it would be the
      // * language of the next start, though the one picked last is shown (applyLangPack leaves it be too)
      return saveLangPack(langPack1, lastRequestedLangCode === langCode);
    });
  }

  export function saveLangPack(langPack: LangPackDifference, apply: boolean) {
    langPack.version ||= App.langPackVersion;

    if(!apply) return langPack;
    return commonStateStorage.set({langPack}).then(() => {
      applyLangPack(langPack);
      return langPack;
    });
  }

  export const polyfillPromise = (function checkIfPolyfillNeeded() {
    if(typeof(Intl) !== 'undefined' && typeof(Intl.PluralRules) !== 'undefined') {
      return Promise.resolve();
    } else {
      return import('./pluralPolyfill').then((_Intl) => {
        (window as any).Intl = Object.assign(typeof(Intl) !== 'undefined' ? Intl : {}, _Intl.default);
      });
    }
  })();

  export function applyLangPack(langPack: LangPackDifference, pageOnly?: boolean) {
    const currentLangCode = lastRequestedLangCode;
    if(langPack.lang_code !== currentLangCode) {
      return;
    }

    try {
      pluralRules = new Intl.PluralRules(lastRequestedNormalizedLangCode);
    } catch(err) {
      console.error('pluralRules error', err);
      pluralRules = new Intl.PluralRules(lastRequestedNormalizedLangCode.split('-', 1)[0]);
    }

    try {
      pluralRules = new Intl.PluralRules(langPack.lang_code);
    } catch(err) {
      console.error('pluralRules error', err);
      pluralRules = new Intl.PluralRules(langPack.lang_code.split('-', 1)[0]);
    }

    strings.clear();
    untranslatedKeys.clear();

    // Before a release English is the branch's own, which come first: the server still has the old wording
    const isLocalKept = IS_UNRELEASED && langPack.lang_code === App.langPackCode;
    for(const string of langPack.strings) {
      const key = string.key as LangPackKey;
      if(isLocalKept && !(string as LocalLangPackString).local && strings.has(key)) continue;
      strings.set(key, string);
    }

    const rtl = langPack.rtl ?? isRTLLangCode(langPack.lang_code);
    if(rtl) {
      strings.forEach((string, key) => {
        if((string as LocalLangPackString).local) untranslatedKeys.add(key);
      });
    }

    if(langPack.countries) {
      countriesList.length = 0;
      countriesList.push(...langPack.countries.countries);

      langPack.countries.countries.forEach((country) => {
        if(country.name) {
          const langPackKey: any = country.default_name;
          strings.set(langPackKey, {
            _: 'langPackString',
            key: langPackKey,
            value: country.name
          });
        }
      });
    }

    applyDirection(currentLangCode, rtl);

    if(lastAppliedLangCode !== currentLangCode) {
      // * the worker's language, which a page-only pack leaves as it is
      if(lastAppliedLangCode && rootScope.myId && !pageOnly) {
        rootScope.managers.appReactionsManager.resetAvailableReactions();
        rootScope.managers.appUsersManager.indexMyself();
        rootScope.managers.dialogsStorage.indexMyDialog();
      }

      lastAppliedLangCode = currentLangCode;
      cachedDateTimeFormats.clear();
      if(!pageOnly) rootScope.dispatchEvent('language_change', currentLangCode);
    }

    updateElements();
  }

  function updateDocumentElements(doc: Document) {
    doc.querySelectorAll<HTMLElement>(`.i18n`).forEach((element) => {
      weakMap.get(element)?.update();
    });

    doc.querySelectorAll<HTMLElement>(`[data-i18n-attr]`).forEach((element) => {
      const instances = attributeWeakMap.get(element);
      if(instances) {
        for(const property in instances) {
          instances[property as IntlAttribute]?.update();
        }
      }
    });
  }

  function updateElements() {
    updateDocumentElements(document);
    const appDoc = getAppWindow()?.document;
    if(appDoc && appDoc !== document) {
      updateDocumentElements(appDoc);
    }

    rootScope.dispatchEventSingle('language_apply');
  }

  // one update at a time: Vite calls the accept callback once per module of a batch, and one that read the strings before another finished would write the older ones back over it
  let localUpdates: Promise<void> = Promise.resolve();
  export function applyLocalUpdate(update: Partial<typeof localStrings> & {version?: number}) {
    return localUpdates = localUpdates.then(() => applyLocalUpdateNow(update)).catch((err) => {
      console.error('local strings update failed', err);
    });
  }

  async function applyLocalUpdateNow(update: Partial<typeof localStrings> & {version?: number}) {
    localVersion = update.version ?? localVersion;
    if(!update.lang && !update.langSign) {
      return;
    }

    const previous = await importLocalStrings();
    if(update.lang) localStrings.lang = update.lang;
    if(update.langSign) localStrings.langSign = update.langSign;
    if(!lastAppliedLangCode) {
      return;
    }

    const isTranslated = (key: LangPackKey) => lastAppliedLangCode !== App.langPackCode &&
      strings.has(key) && !(strings.get(key) as LocalLangPackString).local;
    previous.forEach((module) => (Object.keys(module.default) as LangPackKey[]).forEach((key) => {
      if(isTranslated(key)) return;
      strings.delete(key);
      untranslatedKeys.delete(key);
    }));
    for(const string of localFallbacks(await importLocalStrings())) {
      const key = string.key as LangPackKey;
      if(isTranslated(key)) continue;
      strings.set(key, string);
      if(languageRTL) untranslatedKeys.add(key);
    }
    updateElements();
  }

  function pushNextArgument(out: ReturnType<typeof superFormatter>, args: FormatterArguments, indexHolder: {i: number}, i?: number) {
    const arg = args[i === undefined ? indexHolder.i++ : i];
    if(Array.isArray(arg)) {
      out.push(...arg as any);
    } else {
      out.push(arg);
    }
  }

  function pushPlaceholder(
    out: ReturnType<typeof superFormatter>,
    placeholder: string,
    args: FormatterArguments,
    indexHolder: {i: number}
  ) {
    const index = replaceNonNumber(placeholder);
    pushNextArgument(
      out,
      args,
      indexHolder,
      !index || Number.isNaN(+index) ? undefined : Math.min(args.length - 1, +index - 1)
    );
  }

  function pushLtrPlaceholder(
    out: ReturnType<typeof superFormatter>,
    args: FormatterArguments | undefined,
    indexHolder: {i: number},
    placeholder: string,
    prefix?: string,
    suffix?: string
  ) {
    if(!args) {
      if(prefix) out.push(prefix);
      if(suffix) out.push(suffix);
      return;
    }

    const parts: ReturnType<typeof superFormatter> = [];
    if(prefix) parts.push(prefix);
    pushPlaceholder(parts, placeholder, args, indexHolder);
    if(suffix) parts.push(suffix);
    const span = wrapLeftToRight('');
    for(let i = 0; i < parts.length; ++i) {
      if(parts[i] !== undefined) span.append(parts[i] as any);
    }
    out.push(span);
  }

  function handleRtlMatch(
    out: ReturnType<typeof superFormatter>,
    args: FormatterArguments | undefined,
    indexHolder: {i: number},
    match: string,
    rest: any[]
  ) {
    const [arrow, at, atPlaceholder, sign, signedPlaceholder, signedPercent, percentPlaceholder, percent] = rest;
    if(arrow) {
      const span = document.createElement('span');
      span.classList.add('icon-mirror');
      span.textContent = arrow;
      out.push(span);
    } else if(at) {
      if(atPlaceholder) pushLtrPlaceholder(out, args, indexHolder, atPlaceholder, '@');
      else out.push(wrapLeftToRight(match));
    } else if(sign) {
      pushLtrPlaceholder(out, args, indexHolder, signedPlaceholder, sign, signedPercent);
    } else if(percentPlaceholder) {
      pushLtrPlaceholder(out, args, indexHolder, percentPlaceholder, undefined, percent);
    } else {
      return false;
    }

    return true;
  }

  const IconMap: Record<string, Icon | (() => HTMLElement)> = {
    '>': 'next',
    '<': 'previous'
  };

  const iconsNoWhitespace = '><';
  const iconsKeys = Object.keys(IconMap);
  const COMMON_PATTERN = `(\\*\\*|__)(.+?)\\1|(\\n)|(\\[.+?\\]\\(.*?\\))|(?:^|\\s)(${iconsKeys.join('|')})(?:$|\\s)`;
  // * a percent sign before a digit is no slot: Turkish writes a hundred percent as %100
  const PLACEHOLDER_PATTERN = 'un\\d|%\\d\\$.|%[ds@]';
  const BASE_FORMATTER_REGEXP = new RegExp(`${COMMON_PATTERN}|${PLACEHOLDER_PATTERN}`, 'g');
  // `→` is not Unicode Bidi_Mirrored (unlike `›`), so wrap only `→`.
  const RTL_FORMATTER_REGEXP = new RegExp(
    `${COMMON_PATTERN}|(→)|(?<![\\w%$])(@)(?:(${PLACEHOLDER_PATTERN})|[A-Za-z0-9_]+)|(?<=^|[\\s(\\[«"'])([+\\-])(${PLACEHOLDER_PATTERN})(%(?!\\S))?|(${PLACEHOLDER_PATTERN})(%(?!\\S))|${PLACEHOLDER_PATTERN}`,
    'g'
  );

  export function superFormatter(
    input: string,
    args?: FormatterArguments,
    indexHolder?: {i: number},
    plain?: boolean
  ): Exclude<FormatterArgument, FormatterArgument[]>[] {
    if(!indexHolder) {
      indexHolder = {i: 0};
      const indexes = input.match(/%\d+(?=\$)|un\d+/g);
      if(indexes?.length) {
        indexHolder.i = Math.max(...indexes.map((str) => +replaceNonNumber(str)));
      }
    }

    const out: ReturnType<typeof superFormatter> = [];
    const useRTL = !plain && isEffectiveRTL();
    const regExp = useRTL ? RTL_FORMATTER_REGEXP : BASE_FORMATTER_REGEXP;

    let lastIndex = 0;
    input.replace(regExp, (match, p1: any, p2: any, p3: any, p4: string, p5: string, ...rest: any[]) => {
      const offset: number = rest[rest.length - 2];
      if(offset > lastIndex) {
        out.push(input.slice(lastIndex, offset));
      }

      if(p1) {
        const element = document.createElement(p1 === '**' ? 'b' : 'i');
        element.append(...superFormatter(p2, args, indexHolder, plain) as any);
        out.push(element);
      } else if(p3) {
        out.push(document.createElement('br'));
      } else if(p4) {
        const idx = p4.lastIndexOf(']');
        const text = p4.slice(1, idx);

        const url = p4.slice(idx + 2, p4.length - 1);
        let a: HTMLAnchorElement | undefined;
        if(url && matchUrlProtocol(url)) {
          a = document.createElement('a');
          const wrappedUrl = wrapUrl(url);
          a.href = wrappedUrl.url;
          if(wrappedUrl.onclick) a.setAttribute('onclick', wrappedUrl.onclick + '(this)');
          setBlankToAnchor(a);
        } else {
          a = args?.[indexHolder.i++] as HTMLAnchorElement;

          if(a instanceof DocumentFragment) {
            a = a.firstChild as any;
          } else if(Array.isArray(a)) {
            a = a[0];
          }

          // a string whose link carries its own placeholder ("[x](%1$@)", the macOS packs) or arguments ordered differently from the call (a stored pack from before a reorder) leaves nothing to hang the link on: render the label rather than throwing
          if(typeof(a) !== 'object') {
            a = undefined;
          } else if(a) {
            a.textContent = '';
          }
        }

        const formatted = superFormatter(text, args, indexHolder, plain) as any;
        if(!a) {
          out.push(...formatted);
        } else {
          a.append(...formatted);
          out.push(a);
        }
      } else if(p5) {
        const noWhitespace = iconsNoWhitespace.includes(p5);
        if(!noWhitespace && !match.startsWith(p5)) out.push(match[0]);
        const className = 'inline-icon';
        const i = IconMap[p5];
        if(typeof(i) === 'function') {
          const element = i();
          element.classList.add(className);
          out.push(element);
        } else {
          out.push(Icon(i, className));
        }
        if(!noWhitespace && match.startsWith(p5)) out.push(match[match.length - 1]);
      } else if(!(useRTL && handleRtlMatch(out, args, indexHolder, match, rest)) && args) {
        pushPlaceholder(out, match, args, indexHolder);
      }

      lastIndex = offset + match.length;
      return '';
    });

    if(lastIndex !== input.length) {
      out.push(input.slice(lastIndex));
    }

    return out;
  }

  const COUNT_EXPONENTS: {[suffix: string]: number} = {K: 3, M: 6, B: 9, T: 12};

  function parseFormattedCount(text: string): {value: number, fractionDigits: number} {
    const match = text.replace(/[\s,]/g, '').match(/^-?(\d+)(?:\.(\d+))?([KMBT])?$/);
    if(!match) return {value: +replaceNonNumber(text), fractionDigits: 0};
    const exponent = COUNT_EXPONENTS[match[3]] || 0;
    return {value: +`${match[1]}.${match[2] || 0}e${exponent}`, fractionDigits: match[3] ? 0 : (match[2] || '').length};
  }

  function selectPlural(count: number | string) {
    if(typeof(count) !== 'string') return pluralRules.select(count);
    const {value, fractionDigits} = parseFormattedCount(count);
    // "51.00" is not "one" of anything: the digits shown after the point count (the polyfill of a browser with no Intl.PluralRules does not know fractions)
    const locale = fractionDigits && pluralRules.resolvedOptions?.().locale;
    return (locale ? new Intl.PluralRules(locale, {minimumFractionDigits: Math.min(fractionDigits, 20)}) : pluralRules).select(value);
  }

  export function format<T extends boolean>(
    key: LangPackKey,
    plain?: T,
    args?: FormatterArguments
  ): T extends true ? string : ReturnType<typeof superFormatter> {
    const str = strings.get(key);
    let input: string, form: string | undefined;
    if(str) {
      if(str._ === 'langPackStringPluralized' && args?.length) {
        const s = selectPlural(args[0] as number | string);
        // @ts-ignore
        input = str[s + '_value'];
        form = input ? s : 'other';
        // @ts-ignore
        input ||= str['other_value'];
      } else if(str._ === 'langPackString') {
        input = str.value;
      } else {
        input = key;
      }
    } else {
      input = key;
    }

    const result = superFormatter(input, args, undefined, plain);
    if(plain) {
      const text = result.map((item) => item instanceof HTMLBRElement ? '\n' : (item instanceof Node ? item.textContent : item)).join('');
      return (LANG_MARKS && !isUnmarkedKey(input) ? markString(key, form, text) : text) as any;
    } else {
      // * drawn, even an address: what is drawn as text is no link's address
      return (LANG_MARKS ? markParts(key, form, result) : result) as any;
    }
  }

  export type IntlAttribute = 'aria-label' | 'title';
  type IntlTextProperty = 'innerText' | 'innerHTML' | 'placeholder' | 'textContent';
  type IntlAnyElementBaseOptions = IntlElementBaseOptions<IntlTextProperty | IntlAttribute>;
  export const weakMap: WeakMap<HTMLElement, IntlElementBase<IntlAnyElementBaseOptions>> = new WeakMap();
  const attributeWeakMap: WeakMap<HTMLElement, Partial<Record<IntlAttribute, IntlElement>>> = new WeakMap();

  function isIntlAttribute(property: IntlElementOptions['property']): property is IntlAttribute {
    return property === 'aria-label' || property === 'title';
  }

  export type IntlElementBaseOptions<P extends string = IntlTextProperty> = {
    element?: HTMLElement,
    property?: P,
  };

  abstract class IntlElementBase<Options extends IntlAnyElementBaseOptions> {
    public element: HTMLElement;
    public property: Options['property'];

    constructor(options?: Options) {
      this.element = options?.element || document.createElement('span');
      this.property = options?.property;

      if(!isIntlAttribute(this.property)) {
        this.element.classList.add('i18n');
        weakMap.set(this.element, this);
      }
    }

    abstract update(options?: Options): void;
  }

  // * a fragment is empty once it is put in, so its nodes are kept for the next language; its text is kept as strings, since
  // * `normalize` glues the words of this language to the text nodes
  function keepFragmentNodes(arg: FormatterArgument): FormatterArgument {
    return arg instanceof DocumentFragment ?
      Array.from(arg.childNodes, (node) => node.nodeType === Node.TEXT_NODE ? (node as Text).data : node) :
      arg;
  }

  function isolateUntranslated(element: HTMLElement) {
    const isolate = document.createElement('span');
    isolate.dir = 'ltr';
    isolate.append(...Array.from(element.childNodes));

    const edge = (node: ChildNode | null, pattern: RegExp) => {
      if(node?.nodeType !== Node.TEXT_NODE) return;
      const text = node as Text;
      const match = pattern.exec(text.data);
      if(!match || match[0].length === text.data.length) return;
      text.data = text.data.slice(0, match.index) + text.data.slice(match.index + match[0].length);
      return match[0];
    };

    // Keep joining whitespace outside the LTR isolate so the surrounding line controls its direction.
    const leading = edge(isolate.firstChild, /^\s+/);
    const trailing = edge(isolate.lastChild, /\s+$/);
    element.append(...[leading, isolate, trailing].filter((part): part is string | HTMLSpanElement => Boolean(part)));
  }

  export type IntlElementOptions = IntlAnyElementBaseOptions & {
    key?: LangPackKey,
    args?: FormatterArguments
  };
  export class IntlElement extends IntlElementBase<IntlElementOptions> {
    public key: IntlElementOptions['key'];
    public args: IntlElementOptions['args'];
    private lastAttributeValue: string | undefined;

    constructor(options: IntlElementOptions = {}) {
      super({...options, property: options.property ?? 'innerHTML'});

      if(options?.key) {
        this.update(options);
      }
    }

    private registerAttribute() {
      const property = this.property as IntlAttribute;
      // Marker lives in a data attribute (not `.i18n` or any class) so callers assigning `className` keep it, and attribute labels never collide with `.i18n` CSS/lookup rules or a text IntlElement on the same node.
      this.element.dataset.i18nAttr = '';
      let map = attributeWeakMap.get(this.element);
      if(!map) attributeWeakMap.set(this.element, map = {});
      map[property] = this;
    }

    private unregisterAttribute() {
      const property = this.property as IntlAttribute;
      const map = attributeWeakMap.get(this.element);
      if(map?.[property] === this) {
        delete map[property];
        if(!Object.keys(map).length) {
          attributeWeakMap.delete(this.element);
          delete this.element.dataset.i18nAttr;
        }
      }
    }

    public update(options?: IntlElementOptions) {
      safeAssign(this, options);
      if(options && 'key' in options && !options.key) {
        this.key = undefined;
      }

      if(isIntlAttribute(this.property)) {
        // Leave the attribute alone on refresh if a caller replaced or removed it directly.
        if(!options && this.lastAttributeValue !== undefined && this.element.getAttribute(this.property) !== this.lastAttributeValue) {
          this.unregisterAttribute();
          return;
        }

        if(!this.key) {
          if(this.lastAttributeValue !== undefined) {
            if(this.element.getAttribute(this.property) === this.lastAttributeValue) {
              this.element.removeAttribute(this.property);
            }
            this.lastAttributeValue = undefined;
          }
          this.unregisterAttribute();
          return;
        }

        if(options) {
          this.registerAttribute();
        }
        const formatted = format(this.key, true, this.args);
        this.lastAttributeValue = formatted;
        this.element.setAttribute(this.property, formatted);
        return;
      }

      if(!this.key) {
        this.element.replaceChildren();
        return;
      }

      const property = this.property ?? 'innerHTML';
      if(property === 'innerHTML') {
        this.args = this.args?.map(keepFragmentNodes);
        this.element.replaceChildren(...format(this.key, false, this.args) as any);
        if(this.args?.length) {
          this.element.normalize();
        }

        if(untranslatedKeys.has(this.key)) {
          isolateUntranslated(this.element);
        }
      } else {
        // @ts-ignore
        const v = this.element[property];
        const formatted = format(this.key, true, this.args);

        // * hasOwnProperty won't work here
        if(v === undefined) this.element.dataset[property] = formatted;
        else (this.element as HTMLInputElement)[property] = formatted;
      }
    }

    public compareAndUpdateBool(options?: IntlElementOptions): boolean {
      if(this.key === options?.key && deepEqual(this.args, options?.args)) {
        return false;
      }

      this.update(options);
      return true;
    }

    public compareAndUpdate(options?: IntlElementOptions) {
      if(this.key === options?.key && deepEqual(this.args, options?.args)) {
        return;
      }

      return this.update(options);
    }
  }

  const cachedDateTimeFormats: Map<string, Intl.DateTimeFormat> = new Map();
  let cachedFormatsOffset: number | undefined;
  // * a formatter keeps the time zone it was made in, while Date follows the device to another one
  function dropFormatsOfOtherTimeZone() {
    const offset = new Date().getTimezoneOffset();
    if(cachedFormatsOffset !== offset) {
      cachedFormatsOffset = offset;
      cachedDateTimeFormats.clear();
    }
  }

  export function getDateTimeFormat(options: Intl.DateTimeFormatOptions = {}) {
    dropFormatsOfOtherTimeZone();
    const json = JSON.stringify(options);
    let dateTimeFormat = cachedDateTimeFormats.get(json);
    if(!dateTimeFormat) {
      dateTimeFormat = new Intl.DateTimeFormat(timeFormat ? new Intl.Locale(intlLocale, {hourCycle: timeFormat}) : intlLocale, options);
      cachedDateTimeFormats.set(json, dateTimeFormat);
    }

    return dateTimeFormat;
  }

  // format() on a cached formatter is still ~20x the cost of string concatenation and repeats heavily: memoize per minute of day (max 1440 entries); keyed by formatter so the memo dies with it on a locale/format change
  const timeStringsCache: WeakMap<Intl.DateTimeFormat, Map<number, string>> = new WeakMap();
  const TIME_STRING_OPTIONS: Intl.DateTimeFormatOptions = {hour: '2-digit', minute: '2-digit'};
  const TIME_STRING_OPTIONS_JSON = JSON.stringify(TIME_STRING_OPTIONS);
  function warmTimeStrings(dateTimeFormat: Intl.DateTimeFormat, timeStrings: Map<number, string>) {
    if(cachedDateTimeFormats.get(TIME_STRING_OPTIONS_JSON) !== dateTimeFormat) {
      return;
    }

    const date = new Date();
    let budget = 240;
    for(let minutesKey = 0; minutesKey < 1440; ++minutesKey) {
      if(timeStrings.has(minutesKey)) {
        continue;
      }

      if(--budget < 0) {
        scheduleWarmTimeStrings(dateTimeFormat, timeStrings);
        return;
      }

      const hours = (minutesKey / 60) | 0, minutes = minutesKey % 60;
      date.setHours(hours, minutes, 0, 0);
      // * a DST hole would shift the synthetic date to a different wall time — leave such keys to the lazy path
      if(date.getHours() === hours && date.getMinutes() === minutes) {
        timeStrings.set(minutesKey, dateTimeFormat.format(date));
      }
    }
  }

  function scheduleWarmTimeStrings(dateTimeFormat: Intl.DateTimeFormat, timeStrings: Map<number, string>) {
    const warm = () => warmTimeStrings(dateTimeFormat, timeStrings);
    whenIdle(warm);
  }

  function formatTimeString(date: Date) {
    dropFormatsOfOtherTimeZone();
    // Reuse the serialized options key to avoid JSON.stringify on every timestamp.
    const dateTimeFormat = cachedDateTimeFormats.get(TIME_STRING_OPTIONS_JSON) || getDateTimeFormat(TIME_STRING_OPTIONS);
    let timeStrings = timeStringsCache.get(dateTimeFormat);
    if(!timeStrings) {
      timeStringsCache.set(dateTimeFormat, timeStrings = new Map());
      scheduleWarmTimeStrings(dateTimeFormat, timeStrings);
    }

    const minutesKey = date.getHours() * 60 + date.getMinutes();
    let text = timeStrings.get(minutesKey);
    if(text === undefined) {
      timeStrings.set(minutesKey, text = dateTimeFormat.format(date));
    }

    return text;
  }

  export type IntlDateElementOptions = IntlElementBaseOptions & {
    date?: Date,
    options: Intl.DateTimeFormatOptions
  };
  export class IntlDateElement extends IntlElementBase<IntlDateElementOptions> {
    public date: IntlDateElementOptions['date'];
    public options: IntlDateElementOptions['options'];

    constructor(options: IntlDateElementOptions) {
      super({...options, property: options.property ?? 'textContent'});
      setDirection(this.element);

      if(options?.date) {
        this.update(options);
      }
    }

    public update(options?: IntlDateElementOptions) {
      safeAssign(this, options);

      let text: string;
      if(this.date && this.options.hour && this.options.minute && Object.keys(this.options).length === 2) {
        // * no capitalizeFirstLetter here — hu renders 'de. 12:05' and must not become 'De. 12:05'
        text = formatTimeString(this.date);
      } else {
        const dateTimeFormat = getDateTimeFormat(this.options);
        text = capitalizeFirstLetter(dateTimeFormat.format(this.date));
      }

      (this.element as any)[this.property ?? 'textContent'] = text;
    }
  }

  export function i18n(key: LangPackKey, args?: FormatterArguments) {
    return new IntlElement({key, args}).element;
  }

  export function i18n_(options: IntlElementOptions) {
    return new IntlElement(options).element;
  }

  export function _i18n(element: HTMLElement, key: LangPackKey, args?: FormatterArguments, property?: IntlElementOptions['property']) {
    return new IntlElement({element, key, args, property}).element;
  }
}

export {I18n};
export default I18n;

const i18n = I18n.i18n;
export {i18n};

const i18n_ = I18n.i18n_;
export {i18n_};

const _i18n = I18n._i18n;
export {_i18n};

export function joinElementsWith<T>(
  elements: T[],
  joiner: T | string | ((isLast: boolean) => T)
): T[] {
  const arr = elements.slice(0, 1) as T[];
  for(let i = 1; i < elements.length; ++i) {
    const isLast = (elements.length - 1) === i;
    arr.push(typeof(joiner) === 'function' ? (joiner as any)(isLast) : joiner);
    arr.push(elements[i]);
  }

  return arr;
}


export function join(elements: (Node | string)[], useLast: boolean, plain: true): string;
export function join(elements: (Node | string)[], useLast?: boolean, plain?: false): (string | Node)[];
export function join(elements: (Node | string)[], useLast: boolean, plain: boolean): string | (string | Node)[];
export function join(elements: (Node | string)[], useLast = true, plain?: boolean): string | (string | Node)[] {
  const joined = joinElementsWith(elements, (isLast) => {
    const langPackKey: LangPackKey = isLast && useLast ? 'AutoDownloadSettings.LastDelimeter' : 'AutoDownloadSettings.Delimeter';
    return plain ? I18n.format(langPackKey, true) : i18n(langPackKey);
  });

  return plain ? joined.join('') : joined;
}

export async function handleUpdateLangPack(update: {difference: LangPackDifference}) {
  const {difference} = update;

  if(difference.lang_code !== I18n.getLastRequestedLangCode()) {
    return;
  }

  const storedLangPack = await I18n.getCacheLangPack();
  if(storedLangPack?.lang_code !== difference.lang_code || storedLangPack.lang_code !== I18n.getLastRequestedLangCode()) {
    return;
  }

  if(storedLangPack.version !== difference.from_version) {
    handleUpdateLangPackTooLong(difference);
    return;
  }

  if(difference.strings) {
    const storedStrings = storedLangPack.strings ||= [];
    for(const string of difference.strings) {
      // the entry the server sent earlier, not the bundled English one beside it: the last entry of a key is the one shown
      const existingIndex = storedStrings.findIndex((s) => s.key === string.key && !(s as LocalLangPackString).local);
      if(string._ === 'langPackStringDeleted') {
        if(existingIndex !== -1) storedStrings.splice(existingIndex, 1);
      } else if(existingIndex !== -1) {
        storedStrings[existingIndex] = string;
      } else {
        storedStrings.push(string);
      }
    }
  }

  storedLangPack.version = difference.version;
  storedLangPack.from_version = difference.from_version;

  await I18n.saveLangPack(storedLangPack, true);
}

export function handleUpdateLangPackTooLong(update: {lang_code: string}) {
  const {lang_code} = update;

  if(lang_code !== I18n.getLastRequestedLangCode()) {
    return;
  }

  checkLangPackForUpdates();
}

export function handleStateCleared() {
  handleUpdateLangPackTooLong({lang_code: I18n.getLastRequestedLangCode()});
}

export async function checkLangPackForUpdates() {
  const storedLangPack = await I18n.getCacheLangPack();
  if(storedLangPack.rtl === undefined) {
    // oxlint-disable-next-line tweb/managers-before-await -- the pack is the app's, any account fetches it
    const language = await rootScope.managers.appLangPackManager.getLanguage(storedLangPack.lang_code, 'web').catch((): undefined => undefined);
    if(language && storedLangPack.lang_code === I18n.getLastRequestedLangCode()) {
      storedLangPack.rtl = !!language.pFlags.rtl;
      await I18n.saveLangPack(storedLangPack, true);
    }
  }

  // oxlint-disable-next-line tweb/managers-before-await -- the pack is the app's, any account fetches it
  const difference = await rootScope.managers.appLangPackManager.getDifference(storedLangPack.lang_code, storedLangPack.version);
  if(difference.version > storedLangPack.version) {
    return handleUpdateLangPack({difference});
  }
}

rootScope.addEventListener('langpack_update', handleUpdateLangPack);
rootScope.addEventListener('langpack_update_too_long', handleUpdateLangPackTooLong);
rootScope.addEventListener('state_cleared', handleStateCleared);

MOUNT_CLASS_TO && (MOUNT_CLASS_TO.I18n = I18n);

if((import.meta.env.DEV || import.meta.env.VITE_PREVIEW || import.meta.env.VITE_E2E) && LANG_MARKS) {
  I18n.setLangMarksPack(import('@lib/langMarks/install').then(({default: install}) => install(I18n)));
}

// An edit of the strings or the dev-server version bump (watch-lang.js) would reload every open page. Stays out of the workers: they have no HMR client
if(import.meta.hot) {
  import.meta.hot.accept(['../lang', '../langSign', '../langPackLocalVersion'], ([lang, langSign, version]) => {
    I18n.applyLocalUpdate({lang: lang as any, langSign: langSign as any, version: version?.default});
  });
}
