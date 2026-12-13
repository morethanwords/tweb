import {batch, createEffect, createMemo, createSignal, on, onCleanup, untrack} from 'solid-js';
import type {RichMessage, TextWithEntities} from '@layer';
import type {AppManagers} from '@lib/managers';
import I18n from '@lib/langPack';
import getNewsPostText, {NewsPostText, NewsTranslatedText} from '@components/news/postText';
import {getMessageLanguage, getMessageSourceText, getPeerLanguageResets, isMessageTracked, processMessageForTranslation} from '@stores/peerLanguage';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import makeError from '@helpers/makeError';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {getFloodWaitTime} from '@appManagers/utils/getFloodWaitTime';
import areTranslationsAvailable from '@helpers/areTranslationsAvailable';
import getDoNotTranslateLanguages from '@helpers/getDoNotTranslateLanguages';
import {useAppSettings} from '@stores/appSettings';
import {useAppState} from '@stores/appState';
import type {NewsPost} from '@components/news/feed';
import type {StateSettings} from '@config/state';

/** Short samples are unreliable for automatic language detection. */
const MIN_LETTERS = 16;
const PIECE_TEXTS = 10;
const PIECE_LENGTH = 5000;

export type NewsPostLanguage = TranslatableLanguageISO | '';

export type NewsShownTranslation = NewsTranslatedText & {
  from: TranslatableLanguageISO,
  to: TranslatableLanguageISO
};

const COMMON_LANGUAGES: TranslatableLanguageISO[] = ['en', 'ar', 'ru', 'fa', 'uz', 'fr', 'de', 'zh'];
/** Only limits the common-language fallback. Always include selected and detected languages. */
const OFFERED_LANGUAGES = 8;

export function getOfferedLanguages(
  picked: readonly TranslatableLanguageISO[],
  feed: ReadonlyMap<TranslatableLanguageISO, number> = new Map()
) {
  const languages = [...picked];
  const add = (lang: TranslatableLanguageISO) => !languages.includes(lang) && languages.push(lang);
  [...feed.entries()].sort((a, b) => b[1] - a[1]).forEach(([lang]) => add(lang));
  for(const lang of COMMON_LANGUAGES) {
    if(languages.length >= OFFERED_LANGUAGES) {
      break;
    }

    add(lang);
  }

  return languages;
}

export function withPickedLanguages(offered: readonly TranslatableLanguageISO[], picked: readonly TranslatableLanguageISO[]) {
  return [...offered, ...picked.filter((lang) => !offered.includes(lang))];
}

export function toggleLanguage(list: readonly TranslatableLanguageISO[], lang: TranslatableLanguageISO) {
  return list.includes(lang) ? list.filter((item) => item !== lang) : [...list, lang];
}

export function isTooShortToTranslate(text: string) {
  return text.replace(/https?:\/\/\S+|[#@$]\S+|[^\p{L}]/gu, '').length < MIN_LETTERS;
}

function isForeignLanguage(language: NewsPostLanguage | undefined, to: TranslatableLanguageISO, doNotTranslate: readonly TranslatableLanguageISO[]) {
  return !!language && language !== to && !doNotTranslate.includes(language);
}

/** `override: false` explicitly requests the original; omitting it follows the feed setting. */
export function getNewsTranslationTarget(options: {
  language: NewsPostLanguage | undefined,
  override?: TranslatableLanguageISO | false,
  auto: boolean,
  to: TranslatableLanguageISO,
  doNotTranslate: readonly TranslatableLanguageISO[],
  short?: boolean
}): TranslatableLanguageISO | undefined {
  const {language, override} = options;
  if(override === false || !language) {
    return;
  }

  if(override) {
    return override === language ? undefined : override;
  }

  if(!options.auto || options.short || !isForeignLanguage(language, options.to, options.doNotTranslate)) {
    return;
  }

  return options.to;
}

export type NewsTranslator = ReturnType<typeof createNewsTranslator>;

const isRich = (post: NewsPost) => !post.message.message && !!post.message.rich_message;

export const getNewsTranslationLanguage = (settings: StateSettings) => (settings.news.translateTo || I18n.langCodeNormalized()) as TranslatableLanguageISO;

export function createNewsTranslator(getManagers: () => AppManagers) {
  const [appSettings] = useAppSettings();
  const [appState] = useAppState();

  const canTranslatePost = () => areTranslationsAvailable(appState.appConfig, true) && appSettings.translations.showInMenu;
  const canTranslateFeed = () => areTranslationsAvailable(appState.appConfig);
  const isFeedTranslated = () => !!appSettings.news.translate && canTranslateFeed();
  const language = () => getNewsTranslationLanguage(appSettings);
  const doNotTranslate = createMemo(() => getDoNotTranslateLanguages(appSettings.translations.doNotTranslate));

  // Two edits can share a timestamp. Key by content, including blocks omitted from plain text. For partial rich
  // posts, also include the edit date because the unseen part can change independently.
  const sourceKeys = new WeakMap<object, string>();
  const sourceKey = (post: NewsPost) => {
    let key = sourceKeys.get(post.message);
    if(key === undefined) {
      let content: unknown[];
      if(isRich(post)) {
        content = [post.message.rich_message, post.message.edit_date ?? 0];
      } else {
        const {message, entities} = getNewsPostText(post.message);
        content = [message || '', entities || []];
      }

      key = post.message.mid + '\n' + JSON.stringify(content);
      sourceKeys.set(post.message, key);
    }

    return post.key + '\n' + key;
  };

  const languageOf = (post: NewsPost) => getMessageLanguage(post.message.peerId, post.message.mid);
  const detections = new WeakMap<object, {promise: Promise<void>, resets: number}>();
  const ask = (post: NewsPost): Promise<void> => {
    const {peerId, mid} = post.message;
    const resets = untrack(getPeerLanguageResets);
    let detection = detections.get(post.message);
    if(detection && detection.resets !== resets) {
      if(isMessageTracked(peerId, mid)) detection.resets = resets;
      else detection = undefined;
    }

    if(!detection && !isSessionLeaving(getManagersSession(getManagers()))) {
      detections.set(post.message, detection = {promise: processMessageForTranslation(peerId, mid, post.message), resets});
    }

    return detection?.promise ?? Promise.resolve();
  };
  const told = (post: NewsPost) => ask(post).then((): NewsPostLanguage => untrack(() => languageOf(post)) ?? '');
  const detect = (post: NewsPost) => {
    ask(post);
    return {
      get promise() {
        return told(post);
      },
      language: () => languageOf(post)
    };
  };
  const shortPosts = new WeakMap<object, boolean>();
  const isShort = (post: NewsPost) => {
    let short = shortPosts.get(post.message);
    if(short === undefined) {
      shortPosts.set(post.message, short = isTooShortToTranslate(getMessageSourceText(post.message)));
    }

    return short;
  };

  const [overrides, setOverrides] = createSignal<ReadonlyMap<string, TranslatableLanguageISO | false>>(new Map());
  const [retries, setRetries] = createSignal<ReadonlyMap<string, number>>(new Map());
  const setOverride = (post: NewsPost, value: TranslatableLanguageISO | false) => {
    const next = new Map(overrides());
    next.set(post.key, value);
    setOverrides(next);
  };

  const getFeedTarget = (post: NewsPost, postLanguage: NewsPostLanguage | undefined, auto: boolean, override?: TranslatableLanguageISO | false) => {
    return getNewsTranslationTarget({
      language: postLanguage,
      override,
      auto,
      to: language(),
      doNotTranslate: doNotTranslate(),
      short: isShort(post)
    });
  };
  const getTarget = (post: NewsPost, postLanguage: NewsPostLanguage | undefined, auto = isFeedTranslated()) => {
    return getFeedTarget(post, postLanguage, auto, overrides().get(post.key));
  };

  const texts = new Map<string, Promise<NewsTranslatedText>>();
  const ready = new Map<string, NewsTranslatedText>();
  const postTexts = new Map<string, Set<string>>();
  const textKey = (post: NewsPost, lang: TranslatableLanguageISO) => sourceKey(post) + '\n' + lang;
  const readyText = (post: NewsPost, to: TranslatableLanguageISO | undefined) => to ? ready.get(textKey(post, to)) : undefined;
  type Queued = {
    item: {text: TextWithEntities, peerId?: PeerId, mid?: number},
    rich?: (translated: RichMessage) => NewsTranslatedText,
    lang: TranslatableLanguageISO,
    deferred: CancellablePromise<NewsTranslatedText>,
    wanted: () => boolean,
    askers: (() => boolean)[]
  };
  const queued = new Map<string, Queued>();
  const queue: Queued[] = [];
  let sending = false, epoch = 0;
  // Keep rich requests serial but separate from text batches so a rich-message FLOOD_WAIT doesn't block plain
  // posts.
  let richChain = Promise.resolve();
  const chainRich = (queued: Queued, at: number) => {
    richChain = richChain.then(async() => {
      const {item, rich, lang, deferred} = queued;
      while(true) {
        if(at !== epoch || !queued.wanted() || !queued.askers.some((asking) => asking())) {
          deferred.reject(makeError('UNKNOWN'));
          return;
        }

        try {
          const translated = await getManagers().appTranslationsManager.translateRichMessage({peerId: item.peerId, mid: item.mid, lang});
          translated ? deferred.resolve(rich(translated)) : deferred.reject(makeError('UNKNOWN'));
          return;
        } catch(err) {
          const flood = getFloodWaitTime(err as ApiError);
          if(!flood.hasWaitTime) {
            deferred.reject(err);
            return;
          }

          await pause(flood.waitTime * 1000);
        }
      }
    });
  };
  const sendRich = (queued: Queued) => {
    const at = epoch;
    const {item, lang} = queued;
    Promise.resolve(getManagers().appTranslationsManager.translateRichMessage({peerId: item.peerId, mid: item.mid, lang, onlyCache: true}))
    .catch((): RichMessage => undefined)
    .then((cached) => {
      if(cached && at === epoch) queued.deferred.resolve(queued.rich(cached));
      else chainRich(queued, at);
    });
  };

  const send = async() => {
    if(sending) {
      return;
    }

    sending = true;
    const sendingEpoch = epoch;
    while(queue.length && sendingEpoch === epoch) {
      for(let i = 0; i < queue.length;) {
        const item = queue[i];
        if(item.wanted() && item.askers.some((asking) => asking())) ++i;
        else queue.splice(i, 1)[0].deferred.reject(makeError('UNKNOWN'));
      }

      if(!queue.length) {
        break;
      }

      const {lang} = queue[0];
      const piece: Queued[] = [];
      let length = 0;
      for(let i = 0; i < queue.length && piece.length < PIECE_TEXTS;) {
        const queued = queue[i];
        if(queued.lang !== lang || (piece.length && length + queued.item.text.text.length > PIECE_LENGTH)) {
          ++i;
          continue;
        }

        piece.push(queued);
        length += queued.item.text.text.length;
        queue.splice(i, 1);
      }

      try {
        const results = await getManagers().appTranslationsManager.translateTexts(piece.map(({item}) => item), lang);
        piece.forEach(({deferred}, idx) => results[idx] ? deferred.resolve({text: results[idx]}) : deferred.reject(makeError('UNKNOWN')));
      } catch(err) {
        const flood = getFloodWaitTime(err as ApiError);
        if(flood.hasWaitTime && sendingEpoch === epoch) {
          queue.unshift(...piece);
          await pause(flood.waitTime * 1000);
        } else {
          piece.forEach(({deferred}) => deferred.reject(err));
        }
      }
    }

    if(sendingEpoch === epoch) {
      sending = false;
    }
  };

  // Ask only while a card or a page being prepared still needs the translation.
  const getText = (post: NewsPost, lang: TranslatableLanguageISO, asking: () => boolean) => {
    const key = textKey(post, lang);
    let promise = texts.get(key);
    queued.get(key)?.askers.push(asking);
    if(!promise) {
      const deferred = deferredPromise<NewsTranslatedText>();
      const wanted = () => untrack(() => getTarget(post, languageOf(post))) === lang;
      const rich = isRich(post);
      const {message, entities} = rich ? {} as NewsPostText : getNewsPostText(post.message);
      const item: Queued = {
        item: {
          text: rich ? undefined : {_: 'textWithEntities', text: message, entities: entities || []},
          ...(rich || post.message.message ? {peerId: post.message.peerId, mid: post.message.mid} : {})
        },
        rich: rich ? (translated) => {
          const written = getNewsPostText({...post.message, rich_message: translated});
          return {text: {_: 'textWithEntities', text: written.message, entities: written.entities || []}, rich: translated};
        } : undefined,
        lang,
        deferred,
        wanted,
        askers: [asking]
      };
      queued.set(key, item);
      const dequeue = () => queued.get(key) === item && queued.delete(key);
      deferred.then(dequeue, dequeue);
      if(rich) {
        sendRich(item);
      } else {
        queue.push(item);
        void send();
      }
      const source = sourceKey(post) + '\n';
      let keys = postTexts.get(post.key);
      if(!keys) postTexts.set(post.key, keys = new Set());
      keys.forEach((other) => {
        if(other.startsWith(source)) return;
        keys.delete(other);
        ready.delete(other);
        texts.delete(other);
      });
      keys.add(key);
      const asked: Promise<NewsTranslatedText> = deferred.then((text) => {
        if(texts.get(key) === asked) ready.set(key, text);
        return text;
      });
      texts.set(key, promise = asked);
      asked.catch(() => texts.get(key) === asked && texts.delete(key));
    }

    return promise;
  };

  return {
    canTranslatePost,
    canTranslateFeed,
    isFeedTranslated,
    language,
    doNotTranslate,
    detect,

    use(post: NewsPost) {
      ask(post);
      const postLanguage = () => languageOf(post);
      createEffect(on(getPeerLanguageResets, () => ask(post), {defer: true}));
      const target = createMemo(() => getTarget(post, postLanguage()));
      const translation = (to: TranslatableLanguageISO, translated: NewsTranslatedText): NewsShownTranslation => ({
        ...translated,
        from: untrack(postLanguage) as TranslatableLanguageISO,
        to
      });

      const initial = untrack(target);
      const initialText = readyText(post, initial);
      const [shown, setShown] = createSignal<NewsShownTranslation>(
        initialText ? translation(initial, initialText) : undefined,
        {equals: (a, b) => a?.to === b?.to && a?.text === b?.text}
      );
      const [loading, setLoading] = createSignal(false);
      const retry = createMemo(() => retries().get(post.key) ?? 0);
      createEffect(on([target, retry], ([to]) => {
        const text = readyText(post, to);
        if(!to || text) {
          batch(() => {
            setShown(text ? translation(to, text) : undefined);
            setLoading(false);
          });
          return;
        }

        let current = true;
        onCleanup(() => current = false);
        setLoading(true);
        getText(post, to, () => current).then((text) => current && batch(() => {
          setShown(translation(to, text));
          setLoading(false);
        }), () => current && batch(() => {
          setShown(undefined);
          setLoading(false);
        }));
      }));

      return {shown, loading};
    },

    shownText(post: NewsPost): NewsTranslatedText | undefined {
      return readyText(post, untrack(() => getTarget(post, languageOf(post))));
    },

    async getPostMenuState(post: NewsPost) {
      if(!untrack(canTranslatePost) && !untrack(isFeedTranslated) && untrack(overrides).get(post.key) === undefined) {
        return {translated: false, canTranslate: false, canTranslateTo: false};
      }

      const postLanguage = await told(post);
      const target = untrack(() => getTarget(post, postLanguage));
      const translated = !!target && texts.has(textKey(post, target));
      const foreign = isForeignLanguage(postLanguage, untrack(language), untrack(doNotTranslate));
      return {
        translated,
        canTranslate: !translated && foreign && untrack(canTranslatePost),
        canTranslateTo: (translated || foreign) && untrack(canTranslatePost)
      };
    },
    translatePost: (post: NewsPost, lang = untrack(language)) => batch(() => {
      setOverride(post, lang);
      setRetries((retries) => new Map(retries).set(post.key, (retries.get(post.key) ?? 0) + 1));
    }),
    showOriginal: (post: NewsPost) => setOverride(post, false),

    prepare(posts: NewsPost[], alive: (post: NewsPost) => boolean = () => true) {
      if(!untrack(isFeedTranslated)) {
        return;
      }

      const at = epoch;
      return Promise.all(posts.map(async(post) => {
        const postLanguage = await told(post);
        const to = at === epoch && untrack(() => getTarget(post, postLanguage, true));
        if(to) {
          await getText(post, to, () => alive(post)).catch(noop);
        }
      })).then(noop);
    },

    getForeignLanguages(posts: NewsPost[]) {
      const counts = new Map<TranslatableLanguageISO, number>();
      for(const post of posts) {
        ask(post);
        const postLanguage = languageOf(post);
        if(getFeedTarget(post, postLanguage, true)) {
          const lang = postLanguage as TranslatableLanguageISO;
          counts.set(lang, (counts.get(lang) || 0) + 1);
        }
      }

      return counts;
    },

    prune(posts: NewsPost[]) {
      const live = new Set(posts.map(sourceKey));
      const ofLive = (key: string) => live.has(key.slice(0, key.lastIndexOf('\n')));
      [ready, texts].forEach((map) => map.forEach((_, key) => ofLive(key) || map.delete(key)));
      postTexts.forEach((keys, postKey) => {
        keys.forEach((key) => texts.has(key) || keys.delete(key));
        if(!keys.size) postTexts.delete(postKey);
      });
    },

    reset() {
      ++epoch;
      sending = false;
      // Session-bound requests can be dropped on switch. The new account must not wait on the old chain.
      richChain = Promise.resolve();
      queue.splice(0).forEach(({deferred}) => deferred.reject(makeError('MIDDLEWARE')));
      texts.clear();
      ready.clear();
      postTexts.clear();
      setOverrides(new Map());
    }
  };
}
