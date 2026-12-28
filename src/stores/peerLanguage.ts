import {createMemo, batch, untrack, createRoot, createEffect, createSignal, on, Accessor} from 'solid-js';
import {createStore, reconcile, SetStoreFunction} from 'solid-js/store';
import {Message} from '@layer';
import I18n from '@lib/langPack';
import apiManagerProxy from '@lib/apiManagerProxy';
import {flattenRichMessageContent} from '@lib/richMessage';
import rootScope from '@lib/rootScope';
import detectLanguage from '@lib/tinyld/detect';
import {useAppSettings} from '@stores/appSettings';
import getDoNotTranslateLanguages from '@helpers/getDoNotTranslateLanguages';
import isOwnMessage from '@appManagers/utils/messages/isOwnMessage';

export const MIN_TOTAL_PROCESSED_MESSAGES = 8;
export const MIN_FOREIGN_PERCENTAGE = 0.65;
const MAX_UNKNOWN_PERCENTAGE = 0.65; // * as on Android
const UNKNOWN_LANGUAGE = ''; // * the detector's answer to emoji and words too short to tell

type TT = {
  messages: {[mid: number]: {
    language: TranslatableLanguageISO,
    token: string
  }},
  languages: {[lang: string]: number},
  language: TranslatableLanguageISO | undefined,
  total: number,
  totalForeign: number,
  isFull?: boolean
};

type T = {
  [peerId: PeerId]: TT
};

type ProcessingMessage = {
  token: string,
  promise: Promise<void>
};

export type MessageTranslationTextSource = {
  sourceText: string,
  sourceToken: string
};

let state: T, setState: SetStoreFunction<T>, myLanguages: Accessor<Set<TranslatableLanguageISO>>;
const processingMessages = new Map<string, ProcessingMessage>();
const [resets, setResets] = createSignal(0);
const [assumedLanguages, setAssumedLanguages] = createStore<{[peerId: PeerId]: TranslatableLanguageISO | undefined}>({});
let _createStore: (() => void) | undefined = () => {
  _createStore = undefined;
  [state, setState] = createStore({});

  createRoot(() => {
    const [appSettings] = useAppSettings();
    myLanguages = createMemo(() => {
      const myLanguages = new Set(getDoNotTranslateLanguages(appSettings.translations.doNotTranslate));
      const langCode = I18n.langCodeNormalized();
      if(langCode) myLanguages.add(langCode);

      return myLanguages;
    });

    createEffect(on(
      myLanguages,
      () => batch(() => {
        for(const peerId in state) {
          const current = state[peerId];
          if(!current) {
            continue;
          }

          let newTotalForeign = 0;
          for(const lang in current.languages) {
            if(isForeignLanguage(lang)) {
              newTotalForeign += current.languages[lang];
            }
          }

          setState(peerId.toPeerId(), 'totalForeign', newTotalForeign);
        }
      }),
      {defer: true}
    ));
  });

  const onMessageEdit = (peerId: PeerId, mid: number, message: Message) => {
    const key = getMessageKey(peerId, mid);
    if(!isMessageTracked(peerId, mid, key)) return;
    if(message._ === 'message') {
      processMessageForTranslation(peerId, mid, message).catch(() => {});
    } else {
      forgetMessageForTranslation(peerId, mid, key);
    }
  };
  rootScope.addEventListener('message_edit', ({peerId, mid, message}) => {
    onMessageEdit(peerId, mid, message);
  });
  rootScope.addEventListener('ephemeral_history_edit', ({peerId, mid, message}) => {
    onMessageEdit(peerId, mid, message);
  });

  const onMessagesDelete = (peerId: PeerId, msgs: Iterable<number>) => {
    for(const mid of msgs) {
      const key = getMessageKey(peerId, mid);
      if(isMessageTracked(peerId, mid, key)) {
        forgetMessageForTranslation(peerId, mid, key);
      }
    }
  };
  rootScope.addEventListener('history_delete', ({peerId, msgs}) => {
    onMessagesDelete(peerId, msgs);
  });
  rootScope.addEventListener('ephemeral_history_delete', ({peerId, msgs}) => {
    onMessagesDelete(peerId, msgs);
  });
  rootScope.addEventListener('news_posts_deleted', ({peerId, mids}) => {
    onMessagesDelete(peerId, mids);
  });
  rootScope.addEventListener('news_posts_reread', ({peerId, gone}) => {
    onMessagesDelete(peerId, gone);
  });
  rootScope.addEventListener('peer_history_flush', ({peerId}) => {
    resetPeerLanguage(peerId);
  });
  rootScope.addEventListener('state_cleared', resetPeerLanguages);
  rootScope.addEventListener('account_switched', resetPeerLanguages);
};

function createEmpty(): TT {
  return {
    messages: {},
    languages: {},
    language: undefined,
    total: 0,
    totalForeign: 0
  };
}

export function setPeerLanguageLoaded(peerId: PeerId) {
  _createStore?.();
  if(!untrack(() => state[peerId])) {
    setState(peerId, createEmpty());
  }
  setState(peerId, 'isFull', true);
}

export function resetPeerLanguage(peerId: PeerId) {
  _createStore?.();
  const keyPrefix = `${peerId}_`;
  for(const key of processingMessages.keys()) {
    if(key.startsWith(keyPrefix)) {
      processingMessages.delete(key);
    }
  }
  batch(() => {
    setState({[peerId]: undefined});
    setResets((count) => count + 1);
  });
}

function resetPeerLanguages() {
  processingMessages.clear();
  batch(() => {
    for(const peerId of untrack(() => Object.keys(state))) {
      setState({[+peerId as PeerId]: undefined});
    }
    setAssumedLanguages(reconcile({}));
    setResets((count) => count + 1);
  });
}

/** Consumers that keep messages across a store reset must resubmit them for detection. */
export function getPeerLanguageResets() {
  return resets();
}

function getMessageKey(peerId: PeerId, mid: number) {
  return `${peerId}_${mid}`;
}

function hashMessageContent(value: string) {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for(let index = 0; index < value.length; ++index) {
    const code = value.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x85ebca6b);
  }
  return `${value.length}:${first >>> 0}:${second >>> 0}`;
}

/**
 * The text a message actually shows. A rich message keeps its content in `rich_message` and
 * leaves `message` empty, so anything deciding "what does this message say" has to come here.
 */
export function getMessageSourceText(message: Message.message) {
  return message.rich_message ?
    flattenRichMessageContent(message.rich_message).text :
    message.message || '';
}

export function getMessageTranslationSourceToken(
  message: Message.message,
  sourceText = getMessageSourceText(message)
) {
  return `${message.edit_date || 0}:${hashMessageContent(sourceText)}`;
}

function getCurrentMessage(peerId: PeerId, mid: number) {
  const message = apiManagerProxy.getMessageByPeer(peerId, mid);
  return message?._ === 'message' ? message as Message.message : undefined;
}

export function isMessageTracked(peerId: PeerId, mid: number, key = getMessageKey(peerId, mid)) {
  return !!untrack(() => state[peerId]?.messages[mid]) || processingMessages.has(key);
}

function isForeignLanguage(language: string) {
  return language !== UNKNOWN_LANGUAGE && !myLanguages().has(language as TranslatableLanguageISO);
}

function updatePeerLanguage(peerId: PeerId) {
  const current = untrack(() => state[peerId]);
  if(!current) return;

  let language = current.language;
  let count = language !== undefined ? current.languages[language] || 0 : 0;
  for(const lang in current.languages) {
    const nextCount = current.languages[lang] || 0;
    if(lang !== UNKNOWN_LANGUAGE && nextCount > count) {
      language = lang as TranslatableLanguageISO;
      count = nextCount;
    }
  }

  if(!count) language = undefined;
  if(language !== current.language) {
    setState(peerId, 'language', language);
  }
}

function removeMessageLanguage(peerId: PeerId, mid: number) {
  const current = untrack(() => state[peerId]);
  const entry = current?.messages[mid];
  if(!entry) return;

  const {language} = entry;
  const languageCount = current.languages[language] || 0;
  const isForeign = isForeignLanguage(language);
  batch(() => {
    setState(peerId, 'messages', {[mid]: undefined});
    setState(peerId, 'languages', {[language]: languageCount > 1 ? languageCount - 1 : undefined});
    setState(peerId, 'total', Math.max(0, current.total - 1));
    if(isForeign) {
      setState(peerId, 'totalForeign', Math.max(0, current.totalForeign - 1));
    }
    updatePeerLanguage(peerId);
  });
}

function addMessageLanguage(
  peerId: PeerId,
  mid: number,
  token: string,
  language: TranslatableLanguageISO
) {
  batch(() => {
    let current = untrack(() => state[peerId]);
    if(!current) {
      setState(peerId, current = createEmpty());
    } else if(current.messages[mid]) {
      removeMessageLanguage(peerId, mid);
      current = untrack(() => state[peerId]);
    }

    const languageCount = (current.languages[language] || 0) + 1;
    setState(peerId, 'messages', mid, {language, token});
    setState(peerId, 'languages', language, languageCount);
    setState(peerId, 'total', current.total + 1);
    if(isForeignLanguage(language)) {
      setState(peerId, 'totalForeign', current.totalForeign + 1);
    }
    updatePeerLanguage(peerId);
  });
}

function forgetMessageForTranslation(peerId: PeerId, mid: number, key = getMessageKey(peerId, mid)) {
  processingMessages.delete(key);
  removeMessageLanguage(peerId, mid);
}

export function processMessageForTranslation(
  peerId: PeerId,
  mid: number,
  source?: Message.message | MessageTranslationTextSource
): Promise<void> {
  _createStore?.();
  if(!Number.isInteger(mid)) return Promise.resolve();

  const messageSource = source && '_' in source ? source : undefined;
  const textSource = source && !('_' in source) ? source : undefined;
  const message = messageSource || getCurrentMessage(peerId, mid);
  if(!message || message.pFlags.currentlyTyping) return Promise.resolve();
  // Use other participants' messages to infer chat language. Channel posts count for the channel regardless of who wrote them.
  if(isOwnMessage(message, rootScope.myId) && !message.pFlags.post) return Promise.resolve();

  const text = textSource?.sourceText ?? getMessageSourceText(message);
  const token = textSource?.sourceToken || getMessageTranslationSourceToken(message, text);
  const currentEntry = untrack(() => state[peerId]?.messages[mid]);
  if(currentEntry?.token === token) return Promise.resolve();

  const key = getMessageKey(peerId, mid);
  const currentProcessing = processingMessages.get(key);
  if(currentProcessing?.token === token) return currentProcessing.promise;

  forgetMessageForTranslation(peerId, mid, key);
  if(!text) return Promise.resolve();

  const processing = {token} as ProcessingMessage;
  processing.promise = Promise.resolve()
  .then(() => detectLanguage(text))
  .then((language) => {
    if(processingMessages.get(key) !== processing) return;

    const currentMessage = getCurrentMessage(peerId, mid) ?? messageSource;
    if(!currentMessage || getMessageTranslationSourceToken(currentMessage) !== token) return;
    addMessageLanguage(peerId, mid, token, language);
  })
  .finally(() => {
    if(processingMessages.get(key) === processing) {
      processingMessages.delete(key);
    }
  });
  processingMessages.set(key, processing);
  return processing.promise;
}

export function getMessageLanguage(peerId: PeerId, mid: number): TranslatableLanguageISO | undefined {
  _createStore?.();
  return state[peerId]?.messages[mid]?.language;
}

/** Stands in until the peer's own messages tell a foreign language: they may be too few yet, or mostly in the user's */
export function assumePeerLanguage(peerId: PeerId, language: TranslatableLanguageISO | undefined) {
  _createStore?.();
  setAssumedLanguages(peerId, language);
}

export default function usePeerLanguage(peerId: () => PeerId, onlyIfForeign?: boolean) {
  return createMemo(() => {
    const _peerId = peerId();
    if(!_peerId) {
      return;
    }

    _createStore?.();
    const current = state[_peerId];
    const assumed = assumedLanguages[_peerId];
    if(current && current.total < MIN_TOTAL_PROCESSED_MESSAGES && !current.isFull) {
      return assumed;
    }

    if(onlyIfForeign && current) {
      const unknown = current.languages[UNKNOWN_LANGUAGE] || 0;
      if(
        unknown / current.total >= MAX_UNKNOWN_PERCENTAGE ||
        current.totalForeign / (current.total - unknown) < MIN_FOREIGN_PERCENTAGE
      ) {
        return assumed;
      }
    }

    return current?.language ?? assumed;
  });
}
