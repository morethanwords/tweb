import type {Document, Message, Page, PageBlock, User} from '@layer';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyPhoto} from '@appManagers/appPhotosManager';
import {
  animatedStickerDocument,
  BOT_USER_ID,
  channelChat,
  CHANNEL_PEER_ID,
  CONTACT_PEER_ID,
  MEGAGROUP_PEER_ID,
  NOW,
  photo as basePhoto,
  SELF_PEER_ID,
  selfUser,
  videoChatUsers
} from '@components/popupSandbox/fixtures';
import {seedMirror} from '@components/popupSandbox/bootstrapState';
import {getMockManagers} from '@components/popupSandbox/environment';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import {SETTINGS_INIT} from '@config/state';
import {makeSandboxPdf} from '@components/popupSandbox/stories/pdfViewer';
import {
  closeInAppBrowser,
  openCatalogueInAppBrowser,
  openInstantViewInAppBrowser,
  openPdfInAppBrowser,
  openWebAppInAppBrowser
} from '@components/browser';
import AppMediaViewerAvatar from '@components/mediaViewer/avatar';
import {AppMediaViewerRtmp} from '@components/mediaViewer/rtmp';
import {reportProfilePhoto, setMainProfilePhoto} from '@components/mediaViewer/profilePhotoActions';
import {startPdfTab} from '@components/pdfViewer/tab';
import {PDF_TAB_WATCHED_KEY} from '@components/pdfViewer/protocol';
import WebApp from '@components/webApp';
import apiManagerProxy from '@lib/apiManagerProxy';
import appDownloadManager from '@lib/appDownloadManager';
import rtmpCallsController from '@lib/calls/rtmpCallsController';
import {hlsInstancesByVideo} from '@lib/hls/hlsInstancesByVideo';
import rootScope from '@lib/rootScope';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getAccountSession} from '@lib/accounts/getCurrentAccount';
import themeController from '@helpers/themeController';
import {setAppSettingsSilent} from '@stores/appSettings';
import sampleVideoUrl from '@/tests/fixtures/ephemeralBot/media/video.mp4?url';
import {ensureMediaPlayback} from './mediaPlayback';
import {makeCanvasDataUrl} from './langShotMedia';

const EMBEDDED_PAGE_URL = 'data:text/html,' + encodeURIComponent(
  '<!doctype html><meta charset="utf-8"><style>body{margin:0;height:100vh;display:grid;place-items:center;font:15px system-ui;color:#666}</style>Sandbox mini app'
);

function setupViewer() {
  ensureMediaPlayback();
  appMediaPlaybackController.setPlaybackParams({...SETTINGS_INIT.playbackParams, muted: true});
  getMockManagers().override({
    apiFileManager: {
      downloadMediaURL: ({media, thumb}: {media: MyPhoto | MyDocument, thumb?: {type: string}}) =>
        apiManagerProxy.getCacheContext(media, thumb?.type || (media._ === 'photo' ? 'x' : '')).url
    },
    thumbsStorage: {
      getCacheContext: (media: MyPhoto | MyDocument, type: string) => apiManagerProxy.getCacheContext(media, type || (media._ === 'photo' ? 'x' : ''))
    }
  });
}

function makeMockPhoto(id: string, color = '#2a5a8c'): MyPhoto {
  const url = makeCanvasDataUrl(640, 480, color);
  const photo: MyPhoto = {
    ...basePhoto,
    id,
    date: NOW,
    sizes: [{_: 'photoSize', type: 'x', w: 640, h: 480, size: 1200}]
  };
  seedMirror('thumbs', 'photo' + id, {x: {type: 'x', downloaded: 1200, url}});
  return photo;
}

function makeMockVideoDoc(id: string, {width = 640, height = 480, size = 1200000, duration = 12} = {}): MyDocument {
  const doc: MyDocument = {
    _: 'document',
    pFlags: {},
    id,
    access_hash: '1',
    file_reference: new Uint8Array(),
    date: NOW,
    mime_type: 'video/mp4',
    size,
    dc_id: 2,
    type: 'video',
    thumbs: [{_: 'photoSize', type: 'm', w: 320, h: 180, size: 800}],
    w: width,
    h: height,
    duration,
    supportsStreaming: true,
    file_name: `video-${id}.mp4`,
    attributes: [{
      _: 'documentAttributeVideo',
      pFlags: {supports_streaming: true},
      duration,
      w: width,
      h: height
    }, {
      _: 'documentAttributeFilename',
      file_name: `video-${id}.mp4`
    }]
  };
  seedMirror('thumbs', 'document' + id, {
    '': {type: '', downloaded: size, url: sampleVideoUrl},
    m: {type: 'm', downloaded: 800, url: makeCanvasDataUrl(320, 180, '#2da8e8')}
  });
  return doc;
}

function makeHlsAltDocs(videoDoc: MyDocument): Document.document[] {
  const specs: Array<{id: string, qid: string, w: number, h: number, size: number}> = [
    {id: '951080', qid: '961080', w: 1920, h: 1080, size: 24_000_000},
    {id: '950720', qid: '960720', w: 1280, h: 720, size: 12_000_000},
    {id: '950480', qid: '960480', w: 854, h: 480, size: 5_000_000}
  ];
  const docs: Document.document[] = [];
  for(const spec of specs) {
    docs.push(makeMockVideoDoc(spec.id, {width: spec.w, height: spec.h, size: spec.size, duration: videoDoc.duration}));
    docs.push({
      _: 'document',
      pFlags: {},
      id: spec.qid,
      access_hash: '1',
      file_reference: new Uint8Array(),
      date: NOW,
      mime_type: 'application/x-mpegurl',
      size: 512,
      dc_id: 2,
      file_name: `mtproto:${spec.id}`,
      attributes: [{_: 'documentAttributeFilename', file_name: `mtproto:${spec.id}`}]
    });
  }
  return docs;
}

export async function overrideRecentAnimatedSticker() {
  const sticker: MyDocument = {
    ...animatedStickerDocument,
    id: '930001',
    sticker: 2,
    stickerEmojiRaw: ''
  };
  const animation = await (await fetch('/assets/tgs/Diamond.json')).blob();
  getMockManagers().override({
    apiFileManager: {downloadMedia: () => animation},
    appStickersManager: {
      getRecentStickersStickers: () => [sticker]
    },
    appDocsManager: {
      getDoc: (docId: DocId) => docId === sticker.id ? sticker : undefined
    }
  });
}

export async function openVideoViewer(mode: 'album' | 'downloads') {
  setupViewer();
  const album = mode === 'album';
  const video = album ? makeMockVideoDoc('940002', {duration: 1}) :
    makeMockVideoDoc('950001', {width: 1920, height: 1080, size: 24_000_000, duration: 45});
  const altDocs = album ? undefined : makeHlsAltDocs(video);
  const videoMsg: Message.message = {
    _: 'message',
    pFlags: {out: true},
    id: 9402,
    mid: 9402,
    peer_id: {_: 'peerUser', user_id: CONTACT_PEER_ID},
    peerId: CONTACT_PEER_ID,
    fromId: SELF_PEER_ID,
    date: NOW + 1,
    message: album ? 'Album video' : 'HLS video',
    grouped_id: album ? '940000' : undefined,
    media: {_: 'messageMediaDocument', pFlags: {}, document: video, alt_documents: altDocs}
  };
  const photo = album ? makeMockPhoto('940001', '#35689c') : undefined;
  const photoMsg: Message.message = {
    ...videoMsg,
    id: 9401,
    mid: 9401,
    date: NOW,
    message: 'Album photo',
    media: {_: 'messageMediaPhoto', pFlags: {}, photo}
  };
  const all = album ? [photoMsg, videoMsg] : [videoMsg];
  getMockManagers().override({
    appPeersManager: {noForwards: () => false},
    appMessagesManager: {
      getMessageByPeer: (_peerId: PeerId, mid: number) => all.find((m) => m.mid === mid),
      getMidsByMessage: () => all.map((m) => m.mid),
      getMessagesByGroupedId: () => all,
      canForward: () => true,
      canDeleteMessage: () => true,
      canEditMessage: () => false,
      getHistory: () => ({history: all.map((m) => m.mid), count: all.length, isEnd: {top: true, bottom: true}}),
      getSearch: () => ({history: all, count: all.length})
    },
    appPhotosManager: {getPhoto: (id: string) => id === photo?.id ? photo : undefined},
    appDocsManager: {
      getDoc: (id: DocId) => id === video.id ? video : altDocs?.find((doc) => doc.id === id),
      getAltDocsByDocument: (id: DocId) => id === video.id ? altDocs : undefined
    }
  });

  const viewer = new hotReloadGuard.AppMediaViewer();
  viewer.setSearchContext({peerId: CONTACT_PEER_ID, inputFilter: {_: 'inputMessagesFilterPhotoVideo'}, useSearch: false});
  const prevTargets = album ? [{element: undefined as unknown as HTMLElement, mid: photoMsg.mid!, peerId: photoMsg.peerId!, message: photoMsg}] : [];
  // The player reads the levels once on canplay. The local clip has no network manifest.
  viewer['wholeDiv'].addEventListener('loadedmetadata', ({target}) => {
    if(!(target instanceof HTMLVideoElement)) return;
    target.loop = true;
    hlsInstancesByVideo.set(target, {
      levels: [
        {height: 1080, bitrate: 3_000_000},
        {height: 720, bitrate: 1_500_000},
        {height: 480, bitrate: 700_000}
      ],
      bandwidthEstimate: 2_000_000,
      currentLevel: -1
    } as any);
  }, {capture: true, once: true});
  await viewer.openMedia({message: videoMsg, prevTargets});
}

export async function openAvatarViewer(mode: 'selfSecondary' | 'publicFallback') {
  setupViewer();
  const photo1 = makeMockPhoto('960001', '#2c6e49');
  const photo2 = makeMockPhoto('960002', '#8a4f7d');
  const photos = [photo1, photo2];
  const peerId = mode === 'selfSecondary' ? SELF_PEER_ID : CONTACT_PEER_ID;
  if(mode === 'selfSecondary') {
    const selfPeer = {...selfUser, photo: {_: 'userProfilePhoto', pFlags: {}, photo_id: photo1.id, dc_id: 2}};
    seedMirror('peers', String(SELF_PEER_ID), selfPeer);
  }
  getMockManagers().override({
    appPhotosManager: {
      getPhoto: (id: string) => photos.find((p) => p.id === id),
      getUserPhotos: () => ({photos: photos.map((p) => p.id), count: photos.length})
    }
  });
  const viewer = new AppMediaViewerAvatar(peerId, mode === 'publicFallback' ? photo2.id : undefined);
  zoomAvatar = () => viewer['buttons'].zoomin.click();
  await viewer.openMedia({
    photoId: photo2.id,
    photo: photo2,
    prevTargets: [{element: undefined as unknown as HTMLElement, photoId: photo1.id, photo: photo1}]
  });
  return viewer;
}

export let zoomAvatar: VoidFunction;

export async function triggerProfilePhotoToast(kind: 'user' | 'group' | 'channel') {
  getMockManagers().override({
    appProfileManager: {updateProfilePhoto: () => true},
    appChatsManager: {setExistingPhoto: () => true}
  });
  const peerId = kind === 'user' ? SELF_PEER_ID : kind === 'group' ? MEGAGROUP_PEER_ID : CHANNEL_PEER_ID;
  await setMainProfilePhoto(bindManagersToSession(rootScope.managers), peerId, '960002');
}

export function openProfilePhotoReport(kind: 'group' | 'channel') {
  getMockManagers().override({
    appMessagesManager: {
      report: () => ({
        _: 'reportResultChooseOption',
        title: 'Report',
        options: [
          {_: 'messageReportOption', text: 'Spam', option: new Uint8Array([1])},
          {_: 'messageReportOption', text: 'Violence', option: new Uint8Array([2])}
        ]
      })
    }
  });
  reportProfilePhoto(kind === 'group' ? MEGAGROUP_PEER_ID : CHANNEL_PEER_ID, '960002');
}

export async function openRtmpViewer() {
  setupViewer();
  const joinedCall: any = {
    peerId: CHANNEL_PEER_ID,
    admin: true,
    accountNumber: 1,
    managers: bindManagersToSession(rootScope.managers),
    inputCall: {_: 'inputGroupCall', id: '970001', access_hash: '1'},
    call: {
      _: 'groupCall',
      pFlags: {rtmp_stream: true},
      id: '970001',
      access_hash: '1',
      participants_count: 14,
      stream_dc_id: 2
    },
    state: 2
  };
  (rtmpCallsController as any).currentCall = joinedCall;
  getMockManagers().override({
    appGroupCallsManager: {
      getGroupCallFull: () => joinedCall.call,
      getGroupCallStreamChannels: () => ({channels: []}),
      fetchRtmpUrl: () => ({url: 'rtmps://stream.example.org/', key: 'demo-stream'}),
      stopRecording: () => true
    },
    appProfileManager: {
      getChatFull: () => ({_: 'channelFull', pFlags: {}, id: CHANNEL_PEER_ID.toChatId(), call: joinedCall.inputCall})
    },
    appChatsManager: {
      hasRights: () => true,
      getChat: () => channelChat
    }
  });
  const viewer = new AppMediaViewerRtmp('https://t.me/sandbox_channel?livestream');
  await viewer.openMedia({peerId: CHANNEL_PEER_ID, isAdmin: true});
  return viewer;
}

export function markRtmpRecording() {
  rtmpCallsController.currentCall!.call.record_start_date = NOW;
}

export async function openBrowserCatalogue() {
  const bots: User.user[] = Array.from({length: 12}, (_, i) => {
    const base = videoChatUsers[i % videoChatUsers.length];
    return {
      ...base,
      id: 778100 + i,
      first_name: `Mini App ${i + 1}`,
      last_name: undefined as string | undefined,
      username: `miniapp_${i + 1}_bot`,
      pFlags: {bot: true, bot_has_main_app: true}
    };
  });
  for(const bot of bots) seedMirror('peers', String(bot.id.toPeerId(false)), bot);
  getMockManagers().override({
    appUsersManager: {
      getUser: (userId: UserId) => bots.find((b) => b.id === userId),
      getTopPeers: () => bots
    },
    appAttachMenuBotsManager: {
      getPopularAppBots: () => ({nextOffset: undefined as string | undefined, userIds: [] as BotId[]})
    }
  });
  await openCatalogueInAppBrowser();
}

export async function openBrowserTabs(count: 1 | 2 | 3) {
  closeInAppBrowser();
  await new Promise((r) => setTimeout(r, 50));
  if(count >= 2) {
    openInstantViewInAppBrowser({
      cachedPage: {
        _: 'page',
        pFlags: {},
        url: 'https://telegram.org/blog',
        photos: [],
        documents: [],
        views: 120,
        blocks: [{_: 'pageBlockTitle', text: {_: 'textPlain', text: 'Blog'}}]
      },
      HotReloadGuardProvider: SolidJSHotReloadGuardProvider
    });
  }
  if(count >= 3) {
    openInstantViewInAppBrowser({
      cachedPage: {
        _: 'page',
        pFlags: {},
        url: 'https://telegram.org/faq',
        photos: [],
        documents: [],
        views: 85,
        blocks: [{_: 'pageBlockTitle', text: {_: 'textPlain', text: 'Telegram FAQ'}}]
      },
      HotReloadGuardProvider: SolidJSHotReloadGuardProvider
    });
  }
  const blob = makeSandboxPdf();
  const session = getAccountSession();
  await openPdfInAppBrowser({
    loadFile: () => Promise.resolve(blob),
    fileName: 'Plan.pdf',
    cacheKey: `langshots-pdf-${count}`,
    onDownload: () => {},
    openInNewTab: () => {},
    session
  });
}

let activeWebApp: WebApp;

export async function openWebAppWithMenu() {
  closeInAppBrowser();
  getMockManagers().override({
    appProfileManager: {
      getProfile: () => ({
        _: 'userFull',
        pFlags: {},
        id: BOT_USER_ID,
        settings: {_: 'peerSettings', pFlags: {}},
        bot_info: {_: 'botInfo', pFlags: {}, user_id: BOT_USER_ID, description: 'Sandbox mini app'}
      })
    },
    appBotsManager: {
      checkDownloadFileParams: () => true
    }
  });
  const origInit = WebApp.prototype.init;
  WebApp.prototype.init = function(this: WebApp, ...args: Parameters<WebApp['init']>) {
    activeWebApp = this;
    return origInit.apply(this, args);
  };
  try {
    await openWebAppInAppBrowser({
      webViewResultUrl: {_: 'webViewResultUrl', pFlags: {}, query_id: '1', url: EMBEDDED_PAGE_URL},
      webViewOptions: {botId: BOT_USER_ID, peerId: CONTACT_PEER_ID},
      attachMenuBot: {
        _: 'attachMenuBot',
        pFlags: {},
        bot_id: BOT_USER_ID,
        short_name: 'Sandbox',
        peer_types: [],
        icons: []
      }
    });
  } finally {
    WebApp.prototype.init = origInit;
  }
  if(activeWebApp) {
    activeWebApp['setupSettingsButton']({is_visible: true});
  }
}

export async function triggerWebAppDownloadPrompt() {
  if(!activeWebApp) throw new Error('openWebAppWithMenu must run first');
  (appDownloadManager as any).downloadToDisc = () => Promise.reject(new Error('CROSS_ORIGIN'));
  await activeWebApp['handleFileDownload']({
    url: 'https://telegram.org/file/sandbox-report.pdf',
    file_name: 'sandbox-report.pdf'
  });
}

let pdfHost: MessagePort;

export async function openPdfWithWarning(kind: 'imageLeftOut' | 'partLeftOut') {
  if(!pdfHost) {
    // Identify the reader's port by its first frame, then simulate a later page failing.
    const Channel = window.MessageChannel;
    window.MessageChannel = class extends Channel {
      constructor() {
        super();
        this.port1.addEventListener('message', ({data}) => {
          if(data?.type === 'rendered') pdfHost = this.port1;
        });
      }
    };
    try {
      await openBrowserTabs(1);
      const deadline = performance.now() + 15_000;
      while(!pdfHost && performance.now() < deadline) await new Promise(requestAnimationFrame);
    } finally {
      window.MessageChannel = Channel;
    }
  }
  pdfHost.dispatchEvent(new MessageEvent('message', {data: {type: kind === 'imageLeftOut' ? kind : 'pageFailed'}}));
}

export async function openPdfTabGone() {
  closeInAppBrowser();
  history.replaceState(null, '', location.pathname + location.search);
  await startPdfTab();
}

export async function openPdfTabNight() {
  const token = 'langshots-pdf-token';
  history.replaceState(null, '', `${location.pathname}${location.search}#${token}`);
  await startPdfTab();
  setAppSettingsSilent('theme', 'night');
  themeController.setTheme();
  const blob = makeSandboxPdf();
  (window as any).__langShotsPdfTabFile = {
    type: 'pdfTabFile',
    token,
    data: blob,
    title: 'Sandbox.pdf',
    fileName: 'Sandbox.pdf'
  };
  const iframe = document.createElement('iframe');
  iframe.style.display = 'none';
  document.body.append(iframe);
  await new Promise<void>((resolve) => {
    iframe.onload = () => resolve();
    iframe.srcdoc = `<!doctype html><script>window[${JSON.stringify(PDF_TAB_WATCHED_KEY)}] = new Set([parent.__langShotsPdfTabFile.token]);parent.postMessage(parent.__langShotsPdfTabFile, parent.location.origin);</script>`;
  });
}

export function openInstantViewWithMediaUrl() {
  setupViewer();
  getMockManagers().override({
    appMessagesManager: {
      generateStandaloneOutgoingMessage: (peerId: PeerId) => ({_: 'message', pFlags: {out: true}, peerId, message: ''})
    }
  });
  closeInAppBrowser();
  const photo = makeMockPhoto('980001', '#3b7a57');
  const block: PageBlock.pageBlockPhoto = {
    _: 'pageBlockPhoto',
    pFlags: {},
    photo_id: photo.id,
    url: 'https://telegram.org/faq',
    caption: {
      _: 'pageCaption',
      text: {_: 'textPlain', text: 'Photo with a link'},
      credit: {_: 'textEmpty'}
    }
  };
  const page: Page.page = {
    _: 'page',
    pFlags: {},
    url: 'https://telegram.org/instant-view-sandbox',
    photos: [photo],
    documents: [],
    views: 42,
    blocks: [
      {_: 'pageBlockTitle', text: {_: 'textPlain', text: 'Instant View Media'}},
      block
    ]
  };
  openInstantViewInAppBrowser({
    cachedPage: page,
    HotReloadGuardProvider: SolidJSHotReloadGuardProvider
  });
}
