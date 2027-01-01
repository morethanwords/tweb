import type {Document, Message, WebPage} from '@layer';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {AiSendStyle} from '@components/chat/aiSendStyles';
import {createRoot} from 'solid-js';
import {render} from 'solid-js/web';
import {CellSelection, TableMap} from '@tiptap/pm/tables';
import {
  BOT_PEER_ID,
  channelChat,
  megagroupChat,
  CHANNEL_PEER_ID,
  CONTACT_PEER_ID,
  MEGAGROUP_PEER_ID,
  NOW,
  photo as basePhoto,
  PREMIUM_PEER_ID,
  SELF_PEER_ID,
  stickerDocument,
  videoChatUsers
} from '@components/popupSandbox/fixtures';
import {seedMirror} from '@components/popupSandbox/bootstrapState';
import {getMockManagers} from '@components/popupSandbox/environment';
import Chat from '@components/chat/chat';
import {ChatType} from '@components/chat/chatType';
import ChatInput from '@components/chat/input';
import {getChatInputEditor} from '@components/chat/inputEditor/registry';
import showSuggestPostPopup from '@components/chat/suggestPostPopup';
import DictationScreen from '@components/chat/dictation/screen';
import LiveTextCard from '@components/chat/dictation/liveTextCard';
import {
  attachDictationLanguageMenu,
  getDictationLanguageButtons
} from '@components/chat/dictation/languagePill';
import {setTinyAsrCatalog} from '@lib/dictation/tinyasr/catalog';
import createEnhanceControl, {showEnhanceFailure, type EnhanceControl} from '@components/chat/dictation/enhance/control';
import VoiceRecordingPanel from '@components/chat/voiceRecording/voiceRecordingPanel';
import AutocompletePeerHelper from '@components/chat/autocompletePeerHelper';
import AutocompleteHelperController from '@components/chat/autocompleteHelperController';
import {EmoticonsDropdown} from '@components/emoticonsDropdown';
import MapPreview from '@components/mapPreview';
import RichMessageInput, {type RichMessageInputController} from '@components/richMessageInput';
import {toastNew} from '@components/toast';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import I18n from '@lib/langPack';
import rootScope from '@lib/rootScope';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import deferredPromise from '@helpers/cancellablePromise';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import {ensureMediaPlayback} from './mediaPlayback';
import {makeCanvasDataUrl} from './langShotMedia';

export function selectTableRange(
  anchorRow: number,
  anchorCol: number,
  headRow: number,
  headCol: number
) {
  const field = document.querySelector<HTMLElement>('.input-message-input');
  const chatEditor = field && getChatInputEditor(field);
  const tiptap = (chatEditor as any)?.editor;
  if(!tiptap) throw new Error('rich editor is not mounted');

  const {state, view} = tiptap;
  let tablePos = -1;
  let tableNode: any;
  state.doc.descendants((node: any, pos: number) => {
    if(tablePos !== -1) return false;
    if(node.type.name === 'table') {
      tablePos = pos;
      tableNode = node;
      return false;
    }
  });
  if(!tableNode) throw new Error('no table in document');

  const map = TableMap.get(tableNode);
  const tableStart = tablePos + 1;
  const anchorPos = tableStart + map.positionAt(anchorRow, anchorCol, tableNode);
  const headPos = tableStart + map.positionAt(headRow, headCol, tableNode);
  const selection = CellSelection.create(state.doc, anchorPos, headPos);
  view.dispatch(state.tr.setSelection(selection));
  view.focus();
}

let releasePreparing: () => void;
let uploadStarted: ReturnType<typeof deferredPromise<string>>;
let emitUploadProgress: (progress: {fileName: string, done: number, total: number}) => void;

export async function mountPreparingUploadField() {
  ensureMediaPlayback();
  const container = document.createElement('div');
  container.className = 'langshots-preparing-host';
  container.style.cssText = 'position:fixed;inset:0;z-index:4;overflow:auto;padding:32px;background:var(--surface-color);';
  let field!: RichMessageInputController;
  const prepareGate = deferredPromise<void>();
  releasePreparing = () => prepareGate.resolve();
  uploadStarted = deferredPromise<string>();
  const element = createRoot(() => RichMessageInput({
    captureContext: () => () => true,
    getPremiumRequired: async() => false,
    canSendRich: async() => true,
    onSubmit: noop,
    media: {
      subscribeProgress: (cb) => {
        emitUploadProgress = cb;
        return noop;
      },
      capture: () => ({
        isCurrent: () => true,
        authorize: async() => true,
        prepare: async() => ({document: undefined as any}),
        upload: (_details, fileName) => {
          uploadStarted.resolve(fileName);
          return deferredPromise();
        },
        cancel: noop
      })
    },
    ref: (value) => {field = value;}
  }));
  element.style.cssText = 'margin:16px auto;max-width:700px;';
  container.append(element);
  document.body.append(container);
  field.setExpanded(true);
  await field.richReady;

  const mediaCtrl = field.media as any;
  const origPrepareItem = mediaCtrl.prepareItem.bind(mediaCtrl);
  mediaCtrl.prepareItem = async(item: any) => {
    await prepareGate;
    return await origPrepareItem(item);
  };

  const blob = await (await fetch(makeCanvasDataUrl(320, 240, '#336699'))).blob();
  const file = new File([blob], 'photo.png', {type: 'image/png'});
  field.editor.focusAtEnd(false);
  void field.insertMedia([file], field.editor.captureSelection(), undefined, false);
}

export async function advancePreparingToProcessing() {
  releasePreparing?.();
  const fileName = await uploadStarted;
  emitUploadProgress?.({fileName, done: 100, total: 100});
}

const mapPoint = {_: 'geoPoint', long: 55.2708, lat: 25.2048, access_hash: '1'} as const;

export function mountMapPreviewFixture() {
  const tile = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160">
    <path fill="#eee9dc" d="M0 0h320v160H0z"/><path fill="#c0dfbb" d="M18 37l72-18 17 42-71 17z"/>
    <path stroke="#fff" stroke-width="6" fill="none" d="M-5 41L185-6M-5 91L326 8M9 160L325 81M7 0l44 169M91-4l46 170M195-6l45 171M266-7l42 168"/>
    <path stroke="#9cd5f5" stroke-width="18" fill="none" d="M80-20Q240 63 130 182"/>
    <path stroke="#f8cb87" stroke-width="10" d="M-10 124L330 39"/><circle cx="160" cy="80" r="7" stroke="white" stroke-width="3" fill="#3390ec"/>
  </svg>`);
  getMockManagers().override({apiFileManager: {downloadMediaURL: () => tile}});
  const container = document.createElement('div');
  container.className = 'langshots-map-host';
  container.style.cssText = 'position:fixed;inset:0;z-index:4;display:grid;grid-template-columns:min(352px,100%);place-content:center;background:var(--surface-color);';
  document.body.append(container);
  render(() => MapPreview({geo: mapPoint}), container);
}

export function openSuggestPostChangePopup() {
  showSuggestPostPopup({
    HotReloadGuard: SolidJSHotReloadGuardProvider,
    suggestChange: true,
    onFinish: noop
  });
}

let liveTextCard: LiveTextCard;
let dictationScreen: DictationScreen;
let enhanceControl: EnhanceControl;
let pendingCompose: ReturnType<typeof deferredPromise<any>>;

export function mountDictationFixture(phase: 'listening' | 'ready' = 'ready') {
  setTinyAsrCatalog([
    {documentId: '1', languages: ['silero-vad'], bytes: 1_000_000, version: 1},
    {documentId: '2', languages: ['no-Bokmal', 'no-Nynorsk'], bytes: 42_000_000, version: 1},
    {documentId: '3', languages: ['ar-Gulf', 'ar-Levantine'], bytes: 42_000_000, version: 1},
    {documentId: '4', languages: ['ru', 'ru-Latin-Russian'], bytes: 42_000_000, version: 1}
  ], 1);

  const host = document.createElement('div');
  host.className = 'langshots-dictation-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:4;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:16px;padding:32px;background:var(--surface-color);';

  const composerRow = document.createElement('div');
  composerRow.style.cssText = 'position:relative;display:flex;align-items:center;gap:8px;width:100%;max-width:520px;';

  const field = document.createElement('div');
  field.style.cssText = 'position:relative;flex:1;min-height:54px;border-radius:16px;background:var(--surface-color);box-shadow:0 1px 4px rgba(0,0,0,.15);display:flex;align-items:center;padding:8px 14px;';
  const emojiButton = document.createElement('button');
  emojiButton.type = 'button';
  emojiButton.style.cssText = 'width:36px;height:36px;flex:none;';
  const inputText = document.createElement('div');
  inputText.textContent = 'Dictated draft message ready to polish.';
  inputText.style.cssText = 'flex:1;padding:0 8px;';
  field.append(emojiButton, inputText);

  const sendButton = document.createElement('button');
  sendButton.type = 'button';
  sendButton.className = 'btn-icon btn-circle btn-send send';
  sendButton.style.cssText = 'width:54px;height:54px;flex:none;position:relative;';

  composerRow.append(field, sendButton);
  host.append(composerRow);
  document.body.append(host);

  dictationScreen = new DictationScreen({field, sendButton, emojiButton}, {
    onStop: noop,
    onDiscard: noop,
    onSettings: noop,
    hasSettings: () => phase === 'listening',
    attachLanguageMenu: (pill) => attachDictationLanguageMenu(pill, {
      getButtons: () => getDictationLanguageButtons({
        own: ['en', 'ar', 'no', 'ru', 'fr'],
        onDevice: ['en', 'ar', 'no', 'ru'],
        server: ['de', 'it'],
        isOwnViaGoogle: (lang) => lang === 'fr',
        label: (_lang, name) => I18n.format('Dictation.DownloadSize', true, [name, '42 MB']),
        autoDetect: true,
        chosen: ['en'],
        onAutoDetect: noop,
        onPick: noop,
        onPickVariant: noop
      })
    }),
    onFocusLost: noop
  });
  dictationScreen.setPhase(phase);
  if(phase === 'listening') return;
  dictationScreen.setLanguage('en');

  const mockTones = [{
    _: 'aiComposeTone' as const,
    pFlags: {},
    id: 'tone-formal',
    title: 'Formal',
    name: 'formal'
  }, {
    _: 'aiComposeTone' as const,
    pFlags: {},
    id: 'tone-friendly',
    title: 'Friendly',
    name: 'friendly'
  }];
  getMockManagers().override({
    aiTonesManager: {
      getTones: () => mockTones,
      composeMessageWithAi: () => {
        pendingCompose = deferredPromise();
        return pendingCompose;
      }
    }
  });
  let currentText = 'Dictated draft message ready to polish.';
  enhanceControl = createEnhanceControl({
    managers: bindManagersToSession(rootScope.managers),
    peerId: CONTACT_PEER_ID,
    setBusy: noop,
    getText: () => ({_: 'textWithEntities', text: currentText, entities: []}),
    applyText: async(next) => {
      currentText = next.text;
      inputText.textContent = currentText;
      return true;
    }
  });
  dictationScreen.setEnhance(enhanceControl.element);
  enhanceControl.refresh();
}

export function mountLiveTextFixture() {
  const host = voiceHost();
  const bar = mountVoicePanel(host, false);
  liveTextCard = new LiveTextCard({
    onSend: noop,
    onEdit: noop,
    onSettings: noop,
    onPickLanguage: noop,
    onAutoDetect: noop
  });
  liveTextCard.mount(bar);
  liveTextCard.setLanguage(undefined);
}

export function setDictationDownloadStatus(mode: 'downloading' | 'progress') {
  liveTextCard.setStatus(mode === 'downloading' ? {loaded: 0, total: 0} : {loaded: 12_500_000, total: 50_000_000});
}

export function cancelPendingEnhance() {
  pendingCompose?.resolve({ok: false});
}

export function showDictationEnhanceLimit() {
  showEnhanceFailure('limit');
}

export function showDictationFailureToast(key: 'Dictation.Failed' | 'Dictation.Network' | 'Dictation.Unavailable') {
  toastNew({langPackKey: key, langPackArguments: ['English'], duration: 60_000});
}

export let showVoicePanel: VoidFunction;

function voiceHost() {
  const host = document.createElement('div');
  host.className = 'langshots-voice-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:4;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:24px;padding:32px;background:var(--surface-color);';
  document.body.append(host);
  return host;
}

export function mountVoiceRecordingAndAutocomplete() {
  const host = voiceHost();
  const autoWrap = document.createElement('div');
  autoWrap.className = 'chat-input';
  autoWrap.style.cssText = 'position:relative;width:100%;max-width:480px;height:140px;';
  const autoController = new AutocompleteHelperController();
  const autoHelper = new AutocompletePeerHelper(autoWrap, autoController, 'commands-helper', noop, 'Chat.BotCommands');
  autoHelper.render([{
    peerId: BOT_PEER_ID,
    name: '/secret',
    description: 'Run an ephemeral bot command',
    ephemeral: true
  }], getMiddleware().get());

  host.append(autoWrap);
  showVoicePanel = () => mountVoicePanel(host, true);
}

function mountVoicePanel(host: HTMLElement, paused: boolean) {
  const voiceWrap = document.createElement('div');
  voiceWrap.className = 'chat-input is-recording';
  voiceWrap.style.cssText = 'position:relative;width:100%;max-width:480px;height:54px;';
  const panel = new VoiceRecordingPanel({
    onCancel: noop,
    onPauseToggle: noop,
    onPlayToggle: noop,
    onSeek: noop
  });
  if(paused) panel.setMode('paused');
  panel.setTimer('0:14,2');
  voiceWrap.append(panel.element);

  host.replaceChildren(voiceWrap);
  panel.setPeaks(Array.from({length: 120}, (_, i) => 0.1 + 0.8 * Math.abs(Math.sin(i * 0.22) * Math.cos(i))));
  return voiceWrap;
}

let emoticonsDropdown: EmoticonsDropdown;

export async function mountEmoticonsFixture() {
  const sticker: MyDocument = {
    ...stickerDocument,
    id: '991001',
    stickerEmojiRaw: '😀'
  };
  for(const doc of [sticker, stickerDocument]) {
    const url = `/assets/img/emoji/${doc.stickerEmojiRaw!.codePointAt(0)!.toString(16)}.png`;
    seedMirror('thumbs', 'document' + doc.id, {'': {type: '', downloaded: doc.size, url}});
  }

  getMockManagers().override({
    apiManager: {getLimit: () => 10},
    appStickersManager: {
      getFavedStickersStickers: () => [sticker],
      getRecentStickersStickers: () => [stickerDocument],
      getAllStickers: () => ({_: 'messages.allStickers', hash: '0', sets: []}),
      getFeaturedStickers: () => ({_: 'messages.featuredStickers', pFlags: {}, hash: '0', count: 0, sets: [], unread: []}),
      getPremiumStickers: () => [],
      searchStickers: () => [],
      searchStickersOnServer: () => ({stickers: []}),
      searchStickerSets: () => [],
      getStickersByEmoticon: () => [],
      clearRecentStickers: () => true
    },
    appEmojiManager: {
      getEmojiGroups: () => [],
      getRecentEmojis: () => [],
      prepareAndSearchEmojis: () => [],
      getCustomEmojiDocumentsTogether: () => [],
      searchEmojis: () => [],
      getCustomEmojiDocuments: () => [],
      getCachedCustomEmojiDocuments: (ids: DocId[]) => ids.map((): undefined => undefined),
      getAllCustomEmojiSets: () => ({_: 'messages.allStickers', hash: '0', sets: []})
    },
    appGifsManager: {
      getGifs: () => [],
      searchGifs: () => ({documents: [], nextOffset: ''})
    },
    appMessagesManager: {
      canSendToPeer: () => true
    }
  });

  const host = document.createElement('div');
  host.className = 'langshots-emoticons-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:4;display:flex;justify-content:center;align-items:flex-end;padding:24px;background:var(--surface-color);';
  const anchor = document.createElement('div');
  anchor.style.cssText = 'position:relative;width:min(420px,100%);height:460px;';
  host.append(anchor);
  document.body.append(host);

  emoticonsDropdown = new EmoticonsDropdown({customParentElement: anchor, suppressOutClick: true});
  (emoticonsDropdown as any)._chatInput = {
    chat: {peerId: CONTACT_PEER_ID, canSend: async() => true},
    messageInput: document.createElement('div')
  };
  emoticonsDropdown.getElement().style.cssText = 'position:relative;inset:auto;display:flex;width:100%;height:440px;opacity:1;transform:none;pointer-events:auto;';
  await emoticonsDropdown.toggle(true);
  await emoticonsDropdown['checkRights']();
}

export function selectEmoticonsTab(tab: 'emoji' | 'stickers' | 'gifs') {
  return emoticonsDropdown['selectTab']({emoji: 0, stickers: 1, gifs: 2}[tab], false);
}

type ChatInputFixture = {
  chat: Chat,
  input: ChatInput,
  host: HTMLElement
};

let chatFixture: ChatInputFixture;
let aiSendDeferred: ReturnType<typeof deferredPromise<any>>;

function makeSampleMessages() {
  const voiceDoc: Document.document = {
    _: 'document',
    pFlags: {},
    id: '992001',
    access_hash: '1',
    file_reference: new Uint8Array(),
    date: NOW,
    mime_type: 'audio/ogg',
    size: 12000,
    dc_id: 2,
    type: 'voice',
    duration: 5,
    attributes: [{_: 'documentAttributeAudio', pFlags: {voice: true}, duration: 5}]
  };
  const roundDoc: Document.document = {
    _: 'document',
    pFlags: {},
    id: '992002',
    access_hash: '1',
    file_reference: new Uint8Array(),
    date: NOW,
    mime_type: 'video/mp4',
    size: 48000,
    dc_id: 2,
    type: 'round',
    w: 240,
    h: 240,
    duration: 4,
    attributes: [{_: 'documentAttributeVideo', pFlags: {round_message: true}, duration: 4, w: 240, h: 240}]
  };
  const photo = {
    ...basePhoto,
    id: '992003',
    sizes: [{_: 'photoSize' as const, type: 'x', w: 320, h: 240, size: 1000}]
  };
  seedMirror('thumbs', 'photo' + photo.id, {x: {type: 'x', downloaded: 1000, url: makeCanvasDataUrl(320, 240, '#4477aa')}});

  const makeMsg = (id: number, fromId: PeerId, text: string, media?: any): Message.message => ({
    _: 'message',
    pFlags: fromId === SELF_PEER_ID ? {out: true} : {},
    id,
    mid: id,
    peer_id: {_: 'peerUser', user_id: CONTACT_PEER_ID},
    peerId: CONTACT_PEER_ID,
    fromId,
    date: NOW + id,
    message: text,
    ...(media ? {media} : {})
  });

  const albumPhoto = makeMsg(9907, CONTACT_PEER_ID, '', {_: 'messageMediaPhoto', pFlags: {}, photo});
  const albumVideo = makeMsg(9908, CONTACT_PEER_ID, '', {
    _: 'messageMediaDocument',
    pFlags: {video: true},
    document: {...roundDoc, id: '992004', type: 'video', attributes: [{...roundDoc.attributes[0], pFlags: {}}]}
  });
  albumPhoto.grouped_id = albumVideo.grouped_id = '992005';
  const map = makeMsg(9910, CONTACT_PEER_ID, '');
  map.rich_message = {
    _: 'richMessage', pFlags: {}, photos: [], documents: [],
    blocks: [{
      _: 'pageBlockMap',
      geo: mapPoint,
      zoom: 14, w: 320, h: 180,
      caption: {_: 'pageCaption', text: {_: 'textPlain', text: 'Meeting point'}, credit: {_: 'textEmpty'}}
    }]
  };
  return {
    albumPhoto,
    albumVideo,
    map,
    sticker: makeMsg(9909, CONTACT_PEER_ID, '', {_: 'messageMediaDocument', pFlags: {}, document: stickerDocument}),
    voice: makeMsg(9901, CONTACT_PEER_ID, '', {_: 'messageMediaDocument', pFlags: {}, document: voiceDoc}),
    round: makeMsg(9902, CONTACT_PEER_ID, '', {_: 'messageMediaDocument', pFlags: {}, document: roundDoc}),
    photoCaption: makeMsg(9903, SELF_PEER_ID, 'Photo caption to forward', {_: 'messageMediaPhoto', pFlags: {}, photo}),
    textOther: makeMsg(9904, PREMIUM_PEER_ID, 'Second sender message'),
    textThird: makeMsg(9905, videoChatUsers[0].id.toPeerId(false), 'Third sender message'),
    editable: makeMsg(9906, SELF_PEER_ID, 'Original message being edited')
  };
}

export async function mountChatInputFixture() {
  ensureMediaPlayback();
  const sampleMsgs = makeSampleMessages();
  const allMsgs = Object.values(sampleMsgs);
  const webPage: WebPage.webPage = {
    _: 'webPage',
    pFlags: {has_large_media: true},
    id: '993001',
    url: 'https://telegram.org/blog',
    display_url: 'telegram.org/blog',
    hash: 0,
    site_name: 'Telegram',
    title: 'Telegram Blog',
    description: 'Latest updates from Telegram.'
  };
  const slowmodeChat = {
    _: 'channel' as const,
    pFlags: {megagroup: true, slowmode_enabled: true},
    id: MEGAGROUP_PEER_ID.toChatId(),
    title: 'Slowmode Group',
    photo: {_: 'chatPhotoEmpty' as const},
    date: NOW,
    access_hash: '1'
  };

  getMockManagers().override({
    appMessagesManager: {
      getMessageByPeer: (_peerId: PeerId, mid: number) => allMsgs.find((m) => m.mid === mid),
      getMidsByMessage: (msg: Message.message) => msg.grouped_id ? [sampleMsgs.albumPhoto.mid, sampleMsgs.albumVideo.mid] : [msg.mid],
      getGroupedText: () => sampleMsgs.albumPhoto,
      isAnonymousSending: () => false,
      isRichMessageMapAvailable: () => true,
      getRichMessagePostingState: () => ({mode: 'all', allowed: true, available: true}),
      hasOutgoingMessage: () => true,
      canSend: () => true,
      readMentions: () => undefined
    },
    appEmojiManager: {prepareAndSearchEmojis: () => []},
    appWebPagesManager: {
      getWebPage: () => webPage
    },
    appPeersManager: {
      isBroadcast: (id: PeerId) => id === CHANNEL_PEER_ID,
      isBroadcastGroup: () => false,
      isChannel: (peerId: PeerId) => peerId === CHANNEL_PEER_ID,
      isMegagroup: (peerId: PeerId) => peerId === MEGAGROUP_PEER_ID,
      canPinMessage: () => false
    },
    appChatsManager: {
      getChat: (chatId: ChatId) => chatId === MEGAGROUP_PEER_ID.toChatId() ? slowmodeChat : undefined,
      hasRights: () => true
    },
    dialogsStorage: {
      getForumTopic: () => ({_: 'forumTopic', pFlags: {}, id: 1, date: NOW, title: 'General', icon_color: 0})
    },
    appDraftsManager: {
      getDraft: (): undefined => undefined,
      saveDraft: () => undefined
    },
    appAttachMenuBotsManager: {getAttachMenuBots: () => []},
    appSavedMusicManager: {
      getMyIds: () => []
    },
    aiTonesManager: {
      getTones: () => [],
      composeMessageWithAi: () => {
        aiSendDeferred = deferredPromise();
        return aiSendDeferred;
      }
    }
  });

  const host = document.createElement('div');
  host.className = 'chat tabs-tab active langshots-chat-input-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:4;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;padding:24px;background:var(--surface-color);';

  const chatManagers = bindManagersToSession(rootScope.managers);
  const chat = new Chat(hotReloadGuard.appImManager, chatManagers, false, {elements: true, sharedMedia: true});
  chat.isStandalone = true;
  chat.noInput = false;
  chat.peerId = CONTACT_PEER_ID;
  chat.container = host;
  chat.getMessage = (mid) => allMsgs.find((m) => m.mid === mid);
  chat.bubbles = {canForward: () => true, followChatPadding: () => 0, scrollable: {loadedAll: {bottom: false}}} as unknown as Chat['bubbles'];
  chat.canSend = async() => true;
  chat.historyStorage = {} as any;
  chat.topbar = {onJoinClick: noop} as any;

  const input = chat.input = new ChatInput(chat, hotReloadGuard.appImManager, chatManagers, 'chat-input-main');
  input.getMiddleware = () => chat.destroyMiddlewareHelper.get();
  input.excludeParts = {replyMarkup: true, scheduled: true, botCommands: true};
  input.construct();
  input.constructPeerHelpers();
  input.chatInput.classList.remove('hide');
  // Never save drafts or send real messages
  input.saveDraft = async() => {};
  input.sendMessage = async() => {};

  host.append(input.chatInput);
  document.body.append(host);
  chatFixture = {chat, input, host};
  await input['richMessageInput'].richReady;
  showAiSendStyle(undefined);
}

export async function setChatInputPlaceholderCase(kind: string) {
  const {chat, input} = chatFixture;
  chat.setType(ChatType.Chat);
  chat.peerId = CONTACT_PEER_ID;
  chat.threadId = undefined;
  chat.isForum = false;
  (chat as any).isMonoforum = false;
  (chat as any).canManageDirectMessages = false;
  (chat as any).monoforumThreadId = undefined;
  (chat as any).isBotforum = false;
  (chat as any).canManageBotforumTopics = false;
  (chat as any).isAgent = false;
  (chat as any).starsAmount = undefined;
  (chat as any).stealthMode = undefined;
  (input as any).sendAsPeerId = undefined;
  (input as any).inputState.set({isSuggestingUneditablePostChange: false, isReplying: false});

  switch(kind) {
    case 'welcome':
      chat.setType(ChatType.Welcome);
      break;
    case 'comment':
      chat.peerId = MEGAGROUP_PEER_ID;
      chat.threadId = 42;
      break;
    case 'monoforum-cant-change':
      (chat as any).isMonoforum = true;
      (chat as any).canManageDirectMessages = true;
      (input as any).inputState.set({isSuggestingUneditablePostChange: true});
      break;
    case 'monoforum-choose':
      (chat as any).isMonoforum = true;
      (chat as any).canManageDirectMessages = true;
      break;
    case 'off-thread':
      (chat as any).isBotforum = true;
      break;
    case 'anonymous':
      (input as any).sendAsPeerId = CHANNEL_PEER_ID;
      break;
    case 'stealth':
      chat.setType(ChatType.Stories);
      (chat as any).stealthMode = {_: 'storiesStealthMode', active_until_date: Math.floor(Date.now() / 1000) + 300};
      break;
    case 'story-reply':
      chat.setType(ChatType.Stories);
      chat.peerId = CONTACT_PEER_ID;
      break;
    case 'story-comment':
      chat.setType(ChatType.Stories);
      chat.peerId = CHANNEL_PEER_ID;
      break;
    case 'forum-general':
      chat.peerId = MEGAGROUP_PEER_ID;
      chat.isForum = true;
      break;
    case 'agent':
      (chat as any).isAgent = true;
      break;
    case 'paid-stars':
      (chat as any).starsAmount = 50;
      break;
  }

  const params = await input.getPlaceholderParams(true, {isAnonymousSending: false, isBroadcast: false, isBroadcastGroup: false, isSilentPosting: false});
  input.inputState.set({starsAmount: chat.starsAmount});
  input.updateMessageInputPlaceholder(params);
}

export async function setChatInputHelperCase(kind: string) {
  const {chat, input} = chatFixture;
  chat.peerId = CONTACT_PEER_ID;
  input.clearHelper();
  input.setInputValue(kind === 'webpage-menu' ? 'https://telegram.org/blog' : '', true, false);

  if(kind === 'reply-voice') {
    await input.initMessageReply({replyToMsgId: 9901});
    await input['replyHover'].toggle(true);
  } else if(kind === 'reply-round') {
    await input.initMessageReply({replyToMsgId: 9902});
  } else if(kind === 'reply-quote') {
    await input.initMessageReply({replyToMsgId: 9906, replyToQuote: {text: 'Original message'}});
    await input['replyHover'].toggle(true);
  } else if(kind === 'edit') {
    await input.initMessageEditing(9906);
  } else if(kind === 'edit-discard') {
    await input.initMessageEditing(9906);
    input.setInputValue('Modified text', true, false);
    (input as any).confirmDiscardEditing();
  } else if(kind.startsWith('forward-')) {
    const mids: Record<string, number[]> = {
      'forward-menu': [9903, 9904, 9905],
      'forward-album': [9907, 9908],
      'forward-video': [9908],
      'forward-sticker': [9909],
      'forward-map': [9910]
    };
    input.initMessagesForward({[CONTACT_PEER_ID]: mids[kind]});
    // initMessagesForward returns before the message lookups have attached the menu.
    const deadline = performance.now() + 5_000;
    while(input['currentHover'] !== input['forwardHover']) {
      if(performance.now() >= deadline) throw new Error('Forward helper did not open');
      await new Promise(requestAnimationFrame);
    }
    if(kind === 'forward-menu') await input['forwardHover'].toggle(true);
  } else if(kind === 'webpage-menu') {
    (input as any).lastUrl = undefined;
    (input as any).processWebPage('https://telegram.org/blog', [{_: 'messageEntityUrl', offset: 0, length: 25}]);
    await (input as any).getWebPagePromise;
    await (input as any).webPageHover.toggle(true);
  } else if(kind.startsWith('suggested-')) {
    input.setTopInfo({
      type: 'suggested',
      callerFunc: noop,
      title: I18n.format('SuggestedPosts.SuggestAPost', true),
      subtitle: input['createSuggestedPostSubtitle'](kind.endsWith('-change') ? {changeMid: 9906} : {})
    });
  }
}

export async function setChatInputControlBar(kind: 'subscribe' | 'joinRequest' | 'openBot') {
  const {chat, input} = chatFixture;
  const saved = kind === 'openBot';
  chat.setType(saved ? ChatType.Saved : ChatType.Chat);
  chat.peerId = saved ? SELF_PEER_ID : kind === 'subscribe' ? CHANNEL_PEER_ID : MEGAGROUP_PEER_ID;
  chat.threadId = saved ? BOT_PEER_ID : undefined;
  const peer = kind === 'subscribe' ? channelChat : megagroupChat;
  chat.peer = {...peer, pFlags: {...peer.pFlags, creator: undefined, left: true, join_request: kind === 'joinRequest' || undefined}};
  chat.canSend = async() => false;
  const apply = await input.finishPeerChange({peerId: chat.peerId, middleware: chat.destroyMiddlewareHelper.get()} as Parameters<ChatInput['finishPeerChange']>[0]);
  apply();
}

export function showChatInputJumpButtons() {
  const {input, chat} = chatFixture;
  chat.peerId = CONTACT_PEER_ID;
  chat.setType(ChatType.Chat);
  chat.threadId = undefined;
  chat.canSend = async() => true;
  input.center(false);
  input.chatInput.classList.remove('is-hidden');
  const map: Array<[string, string]> = [
    ['goMentionBtn', 'mention'],
    ['goReactionBtn', 'reaction'],
    ['goPollVoteBtn', 'pollVote']
  ];
  for(const [key, kind] of map) {
    const btn = (input as any)[key] as HTMLElement;
    if(!btn) continue;
    btn.dataset.langshotsJump = kind;
    btn.classList.remove('hide');
    btn.classList.add('is-visible');
  }
}

export function prepareRichAttachMenu() {
  const {input} = chatFixture;
  input.clearHelper();
  input.setMessageInputExpanded(true);
  const editor = input['messageInputEditor'];
  editor.setDocument({type: 'doc', content: ['#4477aa', '#cf937a'].map((color, index) => ({
    type: 'richMedia',
    attrs: {
      previewUrl: makeCanvasDataUrl(480, 160, color),
      block: {
        _: 'pageBlockPhoto', pFlags: {}, photo_id: String(992003 + index),
        caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}
      }
    }
  }))});
  editor.focusAtEnd(false);
  (editor as any).editor.commands.selectAll();
}

export function setChatInputRecordState(mode: 'voice' | 'video' | 'dictationMic' | 'discardPopup') {
  const {input} = chatFixture;
  const rc = (input as any).recordingController;
  input.setInputValue('', true, false);
  if(mode === 'discardPopup') {
    rc?.showDiscardVoicePopup?.();
    return;
  }
  if(rc) {
    rc.canSwitchRecordingMode = () => true;
    rc.isDictationInstead = () => mode === 'dictationMic';
    rc.getActiveRecordingMediaType = () => mode === 'video' ? 'video' : 'voice';
  }
  input.updateSendBtn();
}

/** A chat's style is the server's, kept in the account's state: here the composer is told of one that is nowhere */
function showAiSendStyle(style: AiSendStyle | undefined) {
  const input = chatFixture.input as any;
  input.getAiSendStyle = () => style;
  input.btnSend.classList.toggle('has-ai-send-style', !!style);
  if(input.sendBtnIcon) {
    input.updateSendBtnLabel(style);
    input.updateAiSendSparkles();
  }
}

export async function setAiSendStyleCase(kind: 'fix' | 'style' | 'translate' | 'withEmoji' | 'stop' | 'styleMissing' | 'premiumFlood' | 'error', menu = false) {
  const {chat, input} = chatFixture;
  if(menu) {
    chat.peerId = MEGAGROUP_PEER_ID;
    input['sendMenu'].setPeerParams({peerId: chat.peerId, isPaid: false});
    showAiSendStyle(undefined);
  }
  input.setInputValue('Hello world, this is a message to rewrite.', true, false);

  const stylesByKind: Record<string, AiSendStyle> = {
    fix: {proofRead: true},
    style: {toneNameOrId: 'formal', toneTitle: 'Formal'},
    translate: {translateTo: 'es'},
    withEmoji: {proofRead: true, emojify: true}
  };
  if(kind in stylesByKind) {
    showAiSendStyle(stylesByKind[kind]);
    input.updateSendBtn();
    return;
  }

  const style: AiSendStyle = {toneNameOrId: 'formal', toneTitle: 'Formal'};
  showAiSendStyle(style);
  input.updateSendBtn();
  (input as any).stopAiSendStyle?.();
  const applyPromise = (input as any).applyAiSendStyle(style, () => true, {});
  await new Promise(requestAnimationFrame);
  if(kind === 'stop') {
    return;
  }
  if(kind === 'styleMissing') aiSendDeferred?.resolve({ok: false, isToneMissing: true});
  else if(kind === 'premiumFlood') aiSendDeferred?.resolve({ok: false, isPremiumFlood: true});
  else aiSendDeferred?.resolve({ok: false});
  await applyPromise;
}

export async function showSlowModeTooltip(kind: 'few' | 'tooLong') {
  const {input} = chatFixture;
  await ChatInput.showSlowModeTooltipIfNeeded({
    peerId: MEGAGROUP_PEER_ID,
    managers: bindManagersToSession(rootScope.managers),
    element: input.btnSend,
    container: input.chatInput,
    sendingFew: kind === 'few',
    textOverflow: kind === 'tooLong'
  });
}
