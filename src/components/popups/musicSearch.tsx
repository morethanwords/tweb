import {createEffect, createMemo, createResource, createSignal, For, on, onCleanup, onMount, Show, untrack} from 'solid-js';
import PopupElement, {createPopup, usePopupContext} from '@components/popups/indexTsx';

import Chat from '@components/chat/chat';
import SelectorSearch from '@components/selectorSearch';
import Section from '@components/section';
import wrapDocument from '@components/wrappers/document';
import createFakeAudioMessage, {allocateFakeAudioMid} from '@components/wrappers/fakeAudioMessage';
import LazyLoadQueue from '@components/lazyLoadQueue';
import type {AudioElement} from '@components/audio';
import {emptyMediaListLoaderFactory} from '@components/emptyMediaListLoader';
import {PreloaderTsx} from '@components/putPreloader';
import {wrapAsyncClickHandler} from '@helpers/wrapAsyncClickHandler';
import captureChatSending from '@components/chat/captureChatSending';
import {i18n, LangPackKey} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {BotInlineResult} from '@layer';
import getAudioTitles from '@appManagers/utils/docs/getAudioTitles';
import {MyDocument} from '@appManagers/appDocsManager';
import getDocumentInput from '@appManagers/utils/docs/getDocumentInput';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import findUpClassName from '@helpers/dom/findUpClassName';
import ListenerSetter from '@helpers/listenerSetter';

import css from '@components/popups/musicSearch.module.scss';

export type MusicSearchPopupOptions = {
  chat: Chat
};

// Android waits for three characters before querying the inline music bot.
const GLOBAL_SEARCH_MIN_LENGTH = 3;
const SAVED_MUSIC_PAGE = 50;

type Track = {
  key: string,
  doc: MyDocument,
  searchText: string,
  send: () => MaybePromise<void>
};

function trackSearchText(doc: MyDocument | undefined, fallbackTitle?: string, fallbackPerformer?: string) {
  const titles = doc ? getAudioTitles(doc) : undefined;
  return [
    titles?.title || fallbackTitle,
    titles?.performer || fallbackPerformer
  ].filter(Boolean).join(' ').toLowerCase();
}

export default function showMusicSearchPopup(options: MusicSearchPopupOptions): void {
  const {chat} = options;
  const sending = captureChatSending(chat);

  function Inner() {
    const context = usePopupContext();
    const middleware = untrack(() => context.middlewareHelper).get();
    const managers = untrack(() => context.managers);

    const [query, setQuery] = createSignal('');
    const [globalLoading, setGlobalLoading] = createSignal(false);
    const [globalResults, setGlobalResults] = createSignal<BotInlineResult[]>([]);
    const [botId, setBotId] = createSignal<BotId | null>(null);

    const lazyLoadQueue = new LazyLoadQueue();
    const listenerSetter = new ListenerSetter();
    onCleanup(() => {
      lazyLoadQueue.clear();
      listenerSetter.removeAll();
    });

    const withPayment = wrapAsyncClickHandler(async(send: (sendingParams: ReturnType<Chat['getMessageSendingParams']>) => void) => {
      const sendingParams = await sending.prepareParams(() => context.destroyed);
      if(!sendingParams) return;

      context.hide();
      send(sendingParams);
      sending.getInput()?.onMessageSent(false, true);
    });

    // Every track — playlist or search hit — goes out as the plain document it is, the same way
    // forwarding one out of the saved-music tab does. A search hit is deliberately NOT sent as an
    // inline result: that would stamp the message with a "via @bot" line, which the music picker
    // must never do (tdesktop's music attach box sends the same inputMediaDocument for both).
    const sendDocument = (doc: MyDocument) => withPayment((sendingParams) => {
      managers.appMessagesManager.sendOther({
        ...sendingParams,
        inputMedia: {_: 'inputMediaDocument', id: getDocumentInput(doc), pFlags: {}}
      });
    });

    const userId = rootScope.myId.toUserId();
    const [savedMusic, setSavedMusic] = createSignal<Track[]>([]);
    const [savedLoading, setSavedLoading] = createSignal(false);
    let savedOffset = 0, savedLoadedAll = false;
    const loadSavedMusic = async() => {
      // * the end of the list is reached by itself while a search leaves few rows or none: that would load them all
      if(savedLoadedAll || savedLoading() || query().trim()) return;
      setSavedLoading(true);
      try {
        const {count, documents} = await managers.appSavedMusicManager.getSavedMusic(userId, savedOffset, SAVED_MUSIC_PAGE);
        if(!middleware()) return;

        savedOffset += documents.length;
        savedLoadedAll = !documents.length || savedOffset >= count;
        setSavedMusic((tracks) => tracks.concat(documents.map((doc) => ({
          key: 'saved-' + doc.id,
          doc,
          searchText: trackSearchText(doc),
          send: () => sendDocument(doc)
        }))));
      } catch(err) {
        // * not asked for again: with the list at its end, each answer that changes nothing would ask for the next
        savedLoadedAll = true;
        console.error('saved music error', err);
      } finally {
        if(middleware()) setSavedLoading(false);
      }
    };
    loadSavedMusic();

    const savedTracks = createMemo<Track[]>(() => {
      const q = query().trim().toLowerCase();
      return savedMusic().filter((track) => !q || track.searchText.includes(q));
    });

    let runId = 0;
    const runSearch = async(q: string) => {
      const myRun = ++runId;
      const bid = botId();
      if(!bid || q.length < GLOBAL_SEARCH_MIN_LENGTH) {
        setGlobalResults([]);
        setGlobalLoading(false);
        return;
      }

      setGlobalLoading(true);
      try {
        const botResults = await managers.appInlineBotsManager.getInlineResults(chat.peerId, bid, q, '');
        if(!middleware() || myRun !== runId) return;

        setGlobalResults(botResults.results.filter((r) => {
          return r._ === 'botInlineMediaResult' && (r.document as MyDocument | undefined)?.type === 'audio';
        }));
      } catch(err) {
        if(!middleware() || myRun !== runId) return;
        setGlobalResults([]);
      } finally {
        if(middleware() && myRun === runId) setGlobalLoading(false);
      }
    };

    const globalTracks = createMemo<Track[]>(() => globalResults().map((item) => {
      const doc = (item as BotInlineResult.botInlineMediaResult).document as MyDocument;
      return {
        key: 'global-' + item.id,
        doc,
        searchText: trackSearchText(doc, item.title, item.description),
        send: () => sendDocument(doc)
      };
    }));

    const selectorSearch = new SelectorSearch({
      middlewareHelper: untrack(() => context.middlewareHelper),
      multiSelect: false,
      onInput: () => setQuery(selectorSearch.input.value),
      onChipClick: () => {}
    });
    onCleanup(() => selectorSearch.destroy());

    onMount(async() => {
      const {music_search_username} = await managers.apiManager.getAppConfig();
      if(!middleware() || !music_search_username) {
        return;
      }

      try {
        const user = await managers.appUsersManager.resolveUsername(music_search_username);
        if(!middleware() || user._ !== 'user' || !user.pFlags.bot) {
          return;
        }

        setBotId(user.id);
        runSearch(query());
      } catch(err) {}
    });

    createEffect(on(query, runSearch, {defer: true}));

    const loading = () => savedLoading() || globalLoading();
    const isEmpty = () => !loading() && !savedTracks().length && !globalTracks().length;

    const TrackRow = (props: {track: Track}) => {
      const [element] = createResource(async() => {
        const message = await createFakeAudioMessage({
          doc: props.track.doc,
          peerId: rootScope.myId,
          mid: allocateFakeAudioMid()
        });

        const audio = await wrapDocument({
          message,
          middleware,
          fontWeight: 400,
          voiceAsMusic: true,
          clickable: true,
          lazyLoadQueue,
          autoDownloadSize: 0,
          getSize: () => 320
        }) as AudioElement;
        audio.classList.add('audio-48', 'search-super-item');
        audio.listLoaderFactory = emptyMediaListLoaderFactory;

        attachClickEvent(audio, (e) => {
          if(findUpClassName(e.target as HTMLElement, 'audio-toggle')) {
            return;
          }

          props.track.send();
        }, {listenerSetter});

        return audio;
      });

      return <>{element()}</>;
    };

    const TrackSection = (props: {name: LangPackKey, tracks: Track[]}) => (
      <Show when={props.tracks.length}>
        <Section name={props.name}>
          <For each={props.tracks}>
            {(track) => <TrackRow track={track} />}
          </For>
        </Section>
      </Show>
    );

    return (
      <>
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title title="SharedMusicTab2" />
        </PopupElement.Header>
        {/* Scrollable is `position: absolute; inset: 0` — it needs this positioned box to fill,
            otherwise it covers the header. */}
        <PopupElement.Body class={css.body}>
          <PopupElement.Scrollable onScrolledBottom={loadSavedMusic}>
            {selectorSearch.gradient}
            {selectorSearch.section.container}
            <Show when={loading() && !savedTracks().length && !globalTracks().length}>
              <div class={css.loading}><PreloaderTsx /></div>
            </Show>
            <Show when={isEmpty()}>
              <div class={css.empty}>{i18n('Chat.Search.NothingFound')}</div>
            </Show>
            <TrackSection name="MusicSearch.Profile" tracks={savedTracks()} />
            <TrackSection name="MusicSearch.Global" tracks={globalTracks()} />
          </PopupElement.Scrollable>
        </PopupElement.Body>
      </>
    );
  }

  createPopup(() => (
    <PopupElement class={css.popup}>
      <Inner />
    </PopupElement>
  ));
}
