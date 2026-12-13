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

/**
 * News in other languages, shown in the user's: the posts of the feed translated as they come while that is on
 * (`news.translate`, asked among the posts and switched in the News settings), and any one post translated, into any
 * language, or shown as it is, from its menu. A post's language is told on this device from its text, as a chat's
 * messages' are; what is translated is the post's text, by the server, as a chat translates a message — a rich
 * message's as one, its blocks and all, as its chat translates it.
 *
 * Unlike a chat — translated as it comes for Premium alone — News is translated for everyone, as the iOS client's
 * design has it: `canTranslateFeed` is where that would be ruled otherwise.
 */

/** A post with fewer letters than this is not translated unasked: too little to tell its language by. */
const MIN_LETTERS = 16;
/** A request translates this many texts at most, this long together (one longer goes alone). */
const PIECE_TEXTS = 10;
const PIECE_LENGTH = 5000;

/** A post's language: unknown (`''`) for one with no text to tell it by. */
export type NewsPostLanguage = TranslatableLanguageISO | '';

/** What a post shows of a translation: the languages it is from and into, and the text (a rich message's blocks). */
export type NewsShownTranslation = NewsTranslatedText & {
  from: TranslatableLanguageISO,
  to: TranslatableLanguageISO
};

/** Offered after the user's own and the feed's, not to be translated: the languages most posts are in. */
const COMMON_LANGUAGES: TranslatableLanguageISO[] = ['en', 'ar', 'ru', 'fa', 'uz', 'fr', 'de', 'zh'];
/** About as many as are offered, the user's own and the feed's ones past it shown all the same. */
const OFFERED_LANGUAGES = 8;

/**
 * The languages offered as chips not to be translated, in an order that stays while they are picked: those not
 * translated now, then those of the feed's posts, most posts first, then the common ones.
 */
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

/** The languages offered, with those picked from the list of all of them ("Other") that were not after them. */
export function withPickedLanguages(offered: readonly TranslatableLanguageISO[], picked: readonly TranslatableLanguageISO[]) {
  return [...offered, ...picked.filter((lang) => !offered.includes(lang))];
}

/** A list of languages with `lang` in it or out of it, the other way from how it was. */
export function toggleLanguage(list: readonly TranslatableLanguageISO[], lang: TranslatableLanguageISO) {
  return list.includes(lang) ? list.filter((item) => item !== lang) : [...list, lang];
}

/** Whether a text has too few letters to tell its language by, its links, tags and mentions left out. */
export function isTooShortToTranslate(text: string) {
  return text.replace(/https?:\/\/\S+|[#@$]\S+|[^\p{L}]/gu, '').length < MIN_LETTERS;
}

/** Whether a post in `language` is in another than `to` and one the user does not read: what may be translated. */
function isForeignLanguage(language: NewsPostLanguage | undefined, to: TranslatableLanguageISO, doNotTranslate: readonly TranslatableLanguageISO[]) {
  return !!language && language !== to && !doNotTranslate.includes(language);
}

/**
 * The language a post is shown in, if not its own. Its own choice, from its menu (`override`: a language, or `false`
 * for as it is), stands over the feed's; the feed's translates it into `to` while that is on (`auto`), unless it is
 * in a language the user reads (`doNotTranslate`) or too short to tell (`short`). None while its language is not
 * known.
 */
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

/** A rich message with no text of its own: translated as one, its blocks and all (`translateRichMessage`). */
const isRich = (post: NewsPost) => !post.message.message && !!post.message.rich_message;

/** What News's posts are translated into: the language picked for them, or the interface's. */
export const getNewsTranslationLanguage = (settings: StateSettings) => (settings.news.translateTo || I18n.langCodeNormalized()) as TranslatableLanguageISO;

/** The island's translations: what each post's language is, what each post shows, and the texts got for them. */
export function createNewsTranslator(getManagers: () => AppManagers) {
  const [appSettings] = useAppSettings();
  const [appState] = useAppState();

  const canTranslatePost = () => areTranslationsAvailable(appState.appConfig, true) && appSettings.translations.showInMenu;
  const canTranslateFeed = () => areTranslationsAvailable(appState.appConfig);
  const isFeedTranslated = () => !!appSettings.news.translate && canTranslateFeed();
  const language = () => getNewsTranslationLanguage(appSettings);
  const doNotTranslate = createMemo(() => getDoNotTranslateLanguages(appSettings.translations.doNotTranslate));

  // * What is told of a post's text is kept by the text: the part of the post that has it, and what it says with its
  // * entities — two edits in one second have one edit date —, a rich message by its blocks, whatever its text written
  // * out leaves out (a table's cells, a section's body), and by its edit: one that is a part changes past what it holds
  // * (`pFlags.part`), its blocks here the same. An album's caption may come with its next page, after the
  // * post was shown without it. Once for each copy of a message: an edit comes as another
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

  // * A post's language, told from its text as its chat tells a message's (`processMessageForTranslation`), which keeps
  // * it by the message and what it says: known to its chat as well. Asked once for each copy of a message: an edit
  // * comes as another. One the store has forgotten since — all it was told, or its channel's (the account's state
  // * cleared, the channel's history), not the post's alone (deleted: its own event tells the store) — is told again,
  // * unless the store is telling it anew. None for an account the tab has left: the store is the next one's. What it
  // * is, is read from the store once told, not kept: a telling the store let go of and began again is the same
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
  // * the post's language asked for, what it is once told, and what it is now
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
  // * by each copy of a message, which says what it says — a rich message all its blocks say, as its language is told
  // * by: read as often as the feed's languages are counted
  const shortPosts = new WeakMap<object, boolean>();
  const isShort = (post: NewsPost) => {
    let short = shortPosts.get(post.message);
    if(short === undefined) {
      shortPosts.set(post.message, short = isTooShortToTranslate(getMessageSourceText(post.message)));
    }

    return short;
  };

  // * what a post was asked to show from its menu, over what the feed shows
  const [overrides, setOverrides] = createSignal<ReadonlyMap<string, TranslatableLanguageISO | false>>(new Map());
  // * a translation asked for from a post's menu again (`translatePost`), by post: one that did not come is asked for
  // * anew, that post's alone
  const [retries, setRetries] = createSignal<ReadonlyMap<string, number>>(new Map());
  const setOverride = (post: NewsPost, value: TranslatableLanguageISO | false) => {
    const next = new Map(overrides());
    next.set(post.key, value);
    setOverrides(next);
  };

  // * what the feed's translation would show a post in, and what the post shows, its own choice over that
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

  // * The texts got, by post and language: those in already are shown at once by a post drawn again. A post's text is
  // * sent as text, not as its message, so the posts of many channels go in one request — a request for each channel
  // * at once is what the server answers with FLOOD_WAIT — and is kept as its message's translation all the same
  // * (`translateTexts`); in pieces of its size, one at a time, in the order they were asked for — the feed's, from its
  // * top. A rich message is sent alone, as its message (`translateRichMessage`): its blocks are no text. A FLOOD_WAIT is
  // * waited out, then the same piece is sent again
  const texts = new Map<string, Promise<NewsTranslatedText>>();
  const ready = new Map<string, NewsTranslatedText>();
  // * the keys of what was got for each post, by its key: a new copy of it lets go of its older copies' alone
  const postTexts = new Map<string, Set<string>>();
  const textKey = (post: NewsPost, lang: TranslatableLanguageISO) => sourceKey(post) + '\n' + lang;
  // * the translation into `to` got already, none for no language to translate into
  const readyText = (post: NewsPost, to: TranslatableLanguageISO | undefined) => to ? ready.get(textKey(post, to)) : undefined;
  type Queued = {
    /**
     * the post's text, and its message where it is the message's own (`translateTexts` keeps it as the message's); a rich
     * message's message alone, no text
     */
    item: {text: TextWithEntities, peerId?: PeerId, mid?: number},
    /** a rich message's: what its translation shows, its blocks written out as its text */
    rich?: (translated: RichMessage) => NewsTranslatedText,
    lang: TranslatableLanguageISO,
    deferred: CancellablePromise<NewsTranslatedText>,
    /** the post would still be shown in this language: by the feed's translation, or asked for from its menu */
    wanted: () => boolean,
    /** what asked for it, each while it is there: a card shown, a feed's page on its way */
    askers: (() => boolean)[]
  };
  // * what is queued, by its text's key: one asked for again joins it
  const queued = new Map<string, Queued>();
  const queue: Queued[] = [];
  // * another account's managers drop what this one asked for: what was sending goes, and the queue starts anew
  let sending = false, epoch = 0;
  // * A rich message's translation, asked for as it is wanted, one after another apart from the texts': a FLOOD_WAIT,
  // * which the texts' requests wait out too, holds up none of them. Asked for only while still wanted when its turn
  // * comes, of the account it was asked for; a FLOOD_WAIT longer than the manager waits out is waited out here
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
    // * one its channel has got already, or is getting, is taken from there, not waited for in turn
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
      // * what is not wanted any more (the feed's translation turned off meanwhile) is not sent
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

  // * `asking`: whether what asks is still there (a card, a feed's page); nothing is sent for what nothing asks for any more
  const getText = (post: NewsPost, lang: TranslatableLanguageISO, asking: () => boolean) => {
    const key = textKey(post, lang);
    let promise = texts.get(key);
    queued.get(key)?.askers.push(asking);
    if(!promise) {
      const deferred = deferredPromise<NewsTranslatedText>();
      const wanted = () => untrack(() => getTarget(post, languageOf(post))) === lang;
      // * The text of the post's message, translated as that message — which its channel then shows translated at once,
      // * and taken from there where the channel has it translated already — or a rich message, translated as one and
      // * kept as its message's translation the same way: its translated blocks drawn, written out for the card's text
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
      // * kept while it is still the one asked for: not one let go of meanwhile (its feed's, or its account's)
      // * what was got for the post's older copies goes: an edit is shown from now on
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
      // * a translation that failed is asked for again the next time it is wanted (not one asked for since, by another
      // * account)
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

    /**
     * What a post shows of a translation, as it is wanted and got: inside a card, which it lives as long as. A post
     * shown again with one already in shows it at once; a new one is waited for over the post as it is (`loading`).
     */
    use(post: NewsPost) {
      ask(post);
      const postLanguage = () => languageOf(post);
      // * told again as the store forgets it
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

    /** The translation a post shows now, where it has one in: what a card made now shows from its first frame (`use`). */
    shownText(post: NewsPost): NewsTranslatedText | undefined {
      return readyText(post, untrack(() => getTarget(post, languageOf(post))));
    },

    /**
     * What a post's menu can do with its language, once it is known: show it translated into the feed's language or
     * another, or as it is again. Nothing for a post of no language told, or of one the user reads unless it is
     * shown translated.
     */
    async getPostMenuState(post: NewsPost) {
      // * nothing of its language to offer, without the menu's translation and the feed's: not waited for
      if(!untrack(canTranslatePost) && !untrack(isFeedTranslated) && untrack(overrides).get(post.key) === undefined) {
        return {translated: false, canTranslate: false, canTranslateTo: false};
      }

      const postLanguage = await told(post);
      // * shown translated, or being translated: a translation that did not come (it failed) leaves the post as it is, to
      // * be asked for again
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
      // * the same language again: one that failed is asked for again
      setRetries((retries) => new Map(retries).set(post.key, (retries.get(post.key) ?? 0) + 1));
    }),
    showOriginal: (post: NewsPost) => setOverride(post, false),

    /**
     * The posts of a page that the feed shows translated get their texts before the page is shown, so they come in
     * translated rather than change as they are read. Nothing to wait for while the feed is shown as it is.
     */
    prepare(posts: NewsPost[], alive: (post: NewsPost) => boolean = () => true) {
      if(!untrack(isFeedTranslated)) {
        return;
      }

      // * the account the page is for: one switched to meanwhile is not sent its posts
      const at = epoch;
      return Promise.all(posts.map(async(post) => {
        const postLanguage = await told(post);
        const to = at === epoch && untrack(() => getTarget(post, postLanguage, true));
        if(to) {
          await getText(post, to, () => alive(post)).catch(noop);
        }
      })).then(noop);
    },

    /**
     * The languages of these posts that the feed would translate, with how many posts are in each: what the question
     * among the posts offers. Read as the posts' languages are told.
     */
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

    /**
     * The posts of the feeds kept: what was told and got for the texts of any other (a search's, a feed let go) goes —
     * a feed's are kept as long as the feed is
     */
    prune(posts: NewsPost[]) {
      const live = new Set(posts.map(sourceKey));
      const ofLive = (key: string) => live.has(key.slice(0, key.lastIndexOf('\n')));
      [ready, texts].forEach((map) => map.forEach((_, key) => ofLive(key) || map.delete(key)));
      postTexts.forEach((keys, postKey) => {
        keys.forEach((key) => texts.has(key) || keys.delete(key));
        if(!keys.size) postTexts.delete(postKey);
      });
    },

    /** Another account's feed: what its posts were asked to show is not this one's, nor what is being translated. */
    reset() {
      ++epoch;
      sending = false;
      // * the next account's rich translations wait for nothing of this one's
      richChain = Promise.resolve();
      queue.splice(0).forEach(({deferred}) => deferred.reject(makeError('MIDDLEWARE')));
      texts.clear();
      ready.clear();
      postTexts.clear();
      setOverrides(new Map());
    }
  };
}
