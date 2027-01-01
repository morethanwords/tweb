import type {Page} from '@playwright/test';
import {openEditor} from './composerHelpers';
import {seedLocalStories, type LocalStoriesOptions} from '../storiesViewer.helpers';
import {clickKey, defineFlows, type Flow, type FlowStep} from './flows';
import {waitForKey} from './sandbox';

/*
 * The media editor, every tab, the stories viewer / lists / albums, and the RTMP live stream viewer, on the sandbox's
 * fixtures. The editor and RTMP viewer run with the a11y layer: their controls and sliders have names only there, and
 * those are strings to translate too.
 */

const editorTab = (item: string, key: string): FlowStep => ({item, act: (page) => clickKey(page, key)});

async function openStories(page: Page, options: LocalStoriesOptions) {
  await seedLocalStories(page, options);
  await page.getByRole('button', {name: 'Open local stories', exact: true}).click();
  // paused, the story stays where it is photographed instead of moving on to the next
  await clickKey(page, 'Pause');
}

const storiesFlow = (peer: LocalStoriesOptions['peer']): Flow => ({
  name: `stories of ${peer}`,
  setup: (page) => openStories(page, {
    peer,
    stories: [{id: 1, caption: 'A story caption'}, {id: 2}],
    photoId: '9001001'
  }),
  steps: [
    {item: `stories-${peer}`},
    {item: `stories-${peer}-menu`, act: (page) => clickKey(page, 'MultiAccount.More')}
  ]
});

async function closeActiveMenu(page: Page) {
  const active = page.locator('.btn-menu.active, .popup.active');
  if(await active.count()) {
    await page.keyboard.press('Escape');
    await active.first().waitFor({state: 'hidden', timeout: 3_000});
  }
}

async function dismissStoryHint(page: Page) {
  if(!await page.locator('.tooltip').count()) return;
  await page.evaluate(async() => {
    const {default: tooltipController} = await window.e2eImport('/src/helpers/tooltipController.ts');
    tooltipController.closeAll();
  });
  await page.locator('.tooltip').first().waitFor({state: 'hidden', timeout: 3_000});
}

async function pauseIfPlaying(page: Page) {
  await dismissStoryHint(page);
  if(await page.evaluate(() => window.__langMarks!.lookup().some((o) => o.key === 'Pause' && o.visible))) {
    await clickKey(page, 'Pause');
  }
}

async function focusStoryReply(page: Page) {
  const field = page.locator('.stories-input [contenteditable="true"].input-message-input').first();
  await field.focus({timeout: 5_000});
  await page.locator('.btn-menu-reactions-container.is-visible').waitFor({timeout: 5_000});
}

type SeedStoriesOptions = {
  peer: 'self' | 'private' | 'channel' | 'megagroup',
  stories: Record<string, any>[],
  photoId: string,
  withVideo?: boolean,
  pause?: boolean,
  premium?: boolean,
  highQuality?: boolean,
  seenStoryReactions?: boolean,
  seenStorySound?: boolean,
  canTranslate?: boolean,
  isMuted?: boolean,
  isSubscribed?: boolean,
  hasRights?: boolean,
  replyMode?: {mode: 'none' | 'reply' | 'boost', boostsNeeded?: number},
  stealthActive?: boolean,
  peerHidden?: boolean,
  removal?: 'hide' | 'remove',
  attachedSetsByPhotoId?: Record<string, {id: string, title: string, emojis?: boolean}[]>,
  emojiDocs?: Record<string, {setId: string, title: string, emoji: string}>
};

async function openCustomStories(page: Page, options: SeedStoriesOptions) {
  await page.evaluate(async(options) => {
    const [
      fixtures,
      {seedMirror},
      {getEmojiImageUrl},
      {getMockManagers},
      {default: setSandboxPremium},
      {createStoriesViewerWithProvider},
      {setAppSettingsSilent},
      {appState, setAppStateSilent},
      {default: apiManagerProxy}
    ] = await Promise.all([
      window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
      window.e2eImport('/src/components/popupSandbox/bootstrapState.ts'),
      window.e2eImport('/src/lib/richTextProcessor/emojiImage.ts'),
      window.e2eImport('/src/components/popupSandbox/environment.ts'),
      window.e2eImport('/src/components/popupSandbox/premium.ts'),
      window.e2eImport('/src/components/stories/viewer.tsx'),
      window.e2eImport('/src/stores/appSettings.ts'),
      window.e2eImport('/src/stores/appState.ts'),
      window.e2eImport('/src/lib/apiManagerProxy.ts')
    ]);

    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 960;
    const painter = canvas.getContext('2d');
    const sky = painter!.createLinearGradient(0, 0, 0, canvas.height);
    sky.addColorStop(0, '#234b73');
    sky.addColorStop(.55, '#f2b496');
    sky.addColorStop(.56, '#457999');
    sky.addColorStop(1, '#123656');
    painter!.fillStyle = sky;
    painter!.fillRect(0, 0, canvas.width, canvas.height);
    const thumbUrl = canvas.toDataURL();

    const makePhoto = (id: string, hasStickers?: boolean) => {
      const photo = {
        ...fixtures.photo,
        id,
        pFlags: {...fixtures.photo.pFlags, ...(hasStickers ? {has_stickers: true} : {})},
        sizes: [{_: 'photoSize', type: 'x', w: 640, h: 960, size: 1000}]
      };
      seedMirror('thumbs', 'photo' + id, {x: {type: 'x', downloaded: 1000, url: thumbUrl}});
      return photo;
    };

    const video = options.withVideo && await (await window.e2eImport('/e2e/fixtures/storyVideo.ts')).storyVideo(canvas, 12);

    const makeVideoMedia = (id: string, noSound?: boolean, duration = 12) => {
      const doc = {
        _: 'document',
        id,
        access_hash: '1',
        file_reference: new Uint8Array(),
        date: Math.floor(Date.now() / 1000),
        mime_type: 'video/webm',
        size: video.size,
        dc_id: 2,
        type: 'video',
        w: 640,
        h: 960,
        duration,
        supportsStreaming: false,
        pFlags: {},
        attributes: [{
          _: 'documentAttributeVideo',
          pFlags: noSound ? {nosound: true} : {},
          duration,
          w: 640,
          h: 960
        }]
      };
      apiManagerProxy.mirrors.thumbs['document' + id] = {'': {type: '', downloaded: doc.size, url: video.url}};
      return {_: 'messageMediaDocument', pFlags: {}, document: doc};
    };

    if(options.premium !== undefined) setSandboxPremium(options.premium);
    if(options.highQuality !== undefined) setAppSettingsSilent('stories', 'highQuality', options.highQuality);
    if(options.seenStoryReactions !== undefined) setAppSettingsSilent('seenTooltips', 'storyReactions', options.seenStoryReactions);
    if(options.seenStorySound !== undefined) setAppSettingsSilent('seenTooltips', 'storySound', options.seenStorySound);
    if(options.canTranslate) {
      setAppSettingsSilent('translations', 'showInMenu', true);
      setAppSettingsSilent('translations', 'doNotTranslate', ['en']);
    }
    setAppStateSilent('appConfig', {
      ...appState.appConfig,
      ...(options.canTranslate && {translations_manual_enabled: 'enabled'}),
      stories_stealth_future_period: 1500,
      stories_stealth_past_period: 300
    });

    const makeEmoji = (id: string, emoji: string) => {
      const icon = {...fixtures.stickerDocument, id, stickerEmojiRaw: emoji};
      const url = getEmojiImageUrl(emoji.codePointAt(0)!.toString(16));
      seedMirror('thumbs', 'document' + id, {'': {type: '', downloaded: icon.size, url}});
      return icon;
    };
    const availableReactions = ['❤', '🔥', '👍', '👏', '😍', '🎉'].map((reaction, index) => {
      const icon = makeEmoji(`9370${index}`, reaction);
      return {
        _: 'availableReaction',
        pFlags: {},
        reaction,
        title: reaction,
        static_icon: icon,
        appear_animation: icon,
        select_animation: icon,
        activate_animation: icon,
        effect_animation: icon
      };
    });
    setAppSettingsSilent('liteMode', 'stickers_chat', true);
    apiManagerProxy.mirrors.availableReactions = availableReactions;

    const now = Math.floor(Date.now() / 1000);
    const stories = options.stories.map((shape, index) => {
      const id = shape.id ?? (index + 1);
      const photoId = shape.photoId ?? `${options.photoId}${id}`;
      let media: any;
      if(shape.unsupported) {
        media = {_: 'messageMediaUnsupported'};
      } else if(shape.video) {
        media = makeVideoMedia(photoId, shape.noSound, shape.duration);
      } else {
        media = {_: 'messageMediaPhoto', pFlags: {}, photo: makePhoto(photoId, shape.hasStickers)};
      }
      const {unsupported: _u, video: _v, noSound: _ns, duration: _d, photoId: _p, hasStickers: _hs, dateOffset, ...rest} = shape;
      return {
        ...fixtures.storyItem,
        date: dateOffset !== undefined ? now - dateOffset : now - 60,
        expire_date: now + 86400,
        ...rest,
        id,
        media
      };
    });

    const peerId = options.peer === 'self' ? fixtures.SELF_PEER_ID :
      options.peer === 'private' ? fixtures.CONTACT_PEER_ID :
      options.peer === 'channel' ? fixtures.CHANNEL_PEER_ID :
      fixtures.MEGAGROUP_PEER_ID;
    const basePeer = options.peer === 'self' ? fixtures.selfUser :
      options.peer === 'private' ? fixtures.contactUser :
      options.peer === 'channel' ? fixtures.channelChat :
      fixtures.megagroupChat;

    const state = {stealthActive: !!options.stealthActive};
    (window as any).__snStoryState = state;

    const emojiDocs = options.emojiDocs || {};
    const attachedSetsByPhotoId = options.attachedSetsByPhotoId || {};
    const setTitles = new Map<string, string>();
    Object.values(emojiDocs).forEach(({setId, title}) => setTitles.set(setId, title));
    Object.values(attachedSetsByPhotoId).flat().forEach(({id, title}) => setTitles.set(id, title));

    const emojiReactions = availableReactions.map(({reaction}) => ({_: 'reactionEmoji', emoticon: reaction}));
    const getEmojiDocs = (ids: string[]) => ids.map((id) => emojiDocs[id] ? {
      ...makeEmoji(id, emojiDocs[id].emoji),
      stickerSetInput: {_: 'inputStickerSetID', id: emojiDocs[id].setId, access_hash: '1'}
    } : undefined);

    getMockManagers().override({
      apiFileManager: {
        downloadMediaURL: ({media, thumb}: {media: {id: string, type?: string}, thumb?: object}) =>
          media.type === 'video' && !thumb ? video.url : thumbUrl
      },
      appStoriesManager: {
        getStealthMode: () => ({
          _: 'storiesStealthMode',
          ...(state.stealthActive ? {active_until_date: Math.floor(Date.now() / 1000) + 900} : {})
        }),
        activateStealthMode: () => {
          state.stealthActive = true;
          return {_: 'storiesStealthMode', active_until_date: Math.floor(Date.now() / 1000) + 1500};
        },
        getPeer: () => ({...basePeer, pFlags: {...basePeer.pFlags, ...(options.peerHidden ? {stories_hidden: true} : {})}}),
        getStoryById: (_peerId: number, id: number) => stories.find((story) => story.id === id),
        getPeerStories: () => ({
          stories,
          peer: peerId.isUser() ? {_: 'peerUser', user_id: peerId} : {_: 'peerChannel', channel_id: peerId.toChatId()}
        }),
        getStoriesById: () => stories,
        getStoriesViews: () => stories.map((story) => story.views).filter(Boolean),
        hasRights: () => !!options.hasRights,
        canEditStorySettings: () => false,
        isSubcribedToPeer: () => options.isSubscribed ?? true,
        getPeerStoriesRemoval: () => options.removal ?? 'hide',
        getReplyMode: () => options.replyMode ?? (peerId.isUser() ? {mode: 'reply'} : {mode: 'none'}),
        sendReaction: (): undefined => undefined,
        getAlbums: (): [] => []
      },
      appNotificationsManager: {
        isPeerStoriesMuted: () => !!options.isMuted
      },
      appStickersManager: {
        getAttachedStickers: (_type: string, id: string) => (attachedSetsByPhotoId[id] || []).map((set) => ({
          _: 'stickerSet',
          id: set.id,
          access_hash: '1',
          title: set.title,
          short_name: 'pack_' + set.id,
          count: 10,
          hash: 0,
          pFlags: set.emojis ? {emojis: true} : {}
        })),
        getStickerSet: (input: {id: string}) => ({
          _: 'messages.stickerSet',
          set: {
            _: 'stickerSet',
            id: input.id,
            access_hash: '1',
            title: setTitles.get(input.id) || 'Sticker Pack',
            short_name: 'pack_' + input.id,
            count: 10,
            hash: 0,
            pFlags: {}
          },
          packs: [] as any[],
          keywords: [] as any[],
          documents: [] as any[]
        })
      },
      appEmojiManager: {
        prepareAndSearchEmojis: (): [] => [],
        getCachedCustomEmojiDocuments: getEmojiDocs,
        getCustomEmojiDocuments: getEmojiDocs
      },
      appTranslationsManager: {
        translateText: () => ({_: 'textWithEntities', text: 'Hello friends, this is a lovely story to translate right now', entities: [] as any[]})
      },
      appMessagesManager: {
        canSendToPeer: () => true,
        sendText: (): undefined => undefined,
        sendFile: (): undefined => undefined
      },
      appReactionsManager: {
        getAvailableReactions: () => availableReactions,
        getTopReactions: () => emojiReactions,
        getRecentReactions: () => emojiReactions,
        getAvailableReactionsByMessage: () => ({
          type: 'chatReactionsAll',
          reactions: emojiReactions
        })
      },
      appSavedMusicManager: {
        isInProfile: () => false
      },
      appProfileManager: {
        canViewStatistics: () => false
      },
      appBoostsManager: {
        getBoostsStatus: () => ({
          _: 'premium.boostsStatus',
          pFlags: {},
          level: 1,
          current_level_boosts: 1,
          boosts: 1,
          next_level_boosts: 4,
          boost_url: 'https://t.me/boost/sandbox'
        }),
        getMyBoosts: () => ({_: 'premium.myBoosts', my_boosts: [] as any[], chats: [] as any[], users: [] as any[]})
      }
    });

    createStoriesViewerWithProvider({}, {peers: [{peerId, stories, index: 0, count: stories.length}], index: 0, manualLoad: true});
  }, options);

  await page.locator('[role="dialog"]').waitFor({timeout: 15_000});
  if(options.pause !== false) await clickKey(page, 'Pause');
}

async function openRtmpViewer(page: Page) {
  await page.evaluate(async() => {
    const [
      fixtures,
      {getMockManagers},
      {AdminStreamPopup},
      {default: RtmpDescriptionElement},
      {default: RTMP_STATE},
      {default: rootScope},
      {bindManagersToSession},
      {wrapSolidComponent},
      {runWithHotReloadGuard},
      {getMiddleware}
    ] = await Promise.all([
      window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
      window.e2eImport('/src/components/popupSandbox/environment.ts'),
      window.e2eImport('/src/components/rtmp/adminStreamPopup.tsx'),
      window.e2eImport('/src/components/rtmp/description.ts'),
      window.e2eImport('/src/lib/calls/rtmpState.ts'),
      window.e2eImport('/src/lib/rootScope.ts'),
      window.e2eImport('/src/lib/accounts/bindManagersToAccount.ts'),
      window.e2eImport('/src/helpers/solid/wrapSolidComponent.ts'),
      window.e2eImport('/src/lib/solidjs/runWithHotReloadGuard.tsx'),
      window.e2eImport('/src/helpers/middleware.ts')
    ]);

    getMockManagers().override({
      appGroupCallsManager: {
        fetchRtmpUrl: () => ({url: 'rtmps://dc4-1.rtmp.t.me/s/', key: 'sandbox-stream-key-1234567890'})
      }
    });

    const overlay = document.createElement('div');
    overlay.className = 'media-viewer-whole live night active';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:20;background:#111;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:16px;';

    const topBar = document.createElement('div');
    topBar.style.cssText = 'display:flex;align-items:center;gap:10px;color:#fff;';
    const liveBadge = document.createElement('span');
    liveBadge.style.cssText = 'background:#e53935;color:#fff;padding:2px 8px;border-radius:4px;font-weight:700;font-size:12px;';
    const statusBox = document.createElement('span');
    topBar.append(liveBadge, statusBox);

    const desc = new RtmpDescriptionElement(statusBox, liveBadge);
    desc.update({
      state: RTMP_STATE.CONNECTING
    } as any);

    const panelHost = document.createElement('div');
    panelHost.className = 'admin-popup-container';
    panelHost.style.cssText = 'position:relative;width:100%;max-width:430px;';
    const middleware = getMiddleware().get();
    const managers = bindManagersToSession(rootScope.managers);
    const panelEl = runWithHotReloadGuard(() => wrapSolidComponent(
      () => AdminStreamPopup({peerId: fixtures.CHANNEL_PEER_ID, managers}),
      middleware
    ));
    panelHost.append(panelEl);
    panelEl.style.maxWidth = '100%';

    overlay.append(topBar, panelHost);
    document.body.append(overlay);
  });

  await page.locator('.rtmp-player-empty-title').waitFor({timeout: 15_000});
  await page.locator('.rtmp-data-row-copy').waitFor({timeout: 10_000});
}

async function mountStoriesListAndAlbums(page: Page) {
  await page.evaluate(async() => {
    const [
      {makeCanvasDataUrl},
      fixtures,
      {seedMirror},
      {getMockManagers},
      {default: StoriesList},
      {StoriesProfileList, profileStoriesButtonMenu},
      {default: Scrollable},
      {default: ButtonMenuToggle},
      {default: ListenerSetter},
      {wrapSolidComponent},
      {runWithHotReloadGuard},
      {getMiddleware}
    ] = await Promise.all([
      window.e2eImport('/e2e/fixtures/langShotMedia.ts'),
      window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
      window.e2eImport('/src/components/popupSandbox/bootstrapState.ts'),
      window.e2eImport('/src/components/popupSandbox/environment.ts'),
      window.e2eImport('/src/components/stories/list.tsx'),
      window.e2eImport('/src/components/stories/profileList.tsx'),
      window.e2eImport('/src/components/scrollable.ts'),
      window.e2eImport('/src/components/buttonMenuToggle.ts'),
      window.e2eImport('/src/helpers/listenerSetter.ts'),
      window.e2eImport('/src/helpers/solid/wrapSolidComponent.ts'),
      window.e2eImport('/src/lib/solidjs/runWithHotReloadGuard.tsx'),
      window.e2eImport('/src/helpers/middleware.ts')
    ]);

    const thumbUrl = makeCanvasDataUrl(320, 480, '#2c5e8a');

    const makeStory = (id: number) => {
      const photoId = `90090${id}`;
      const photo = {
        ...fixtures.photo,
        id: photoId,
        sizes: [{_: 'photoSize', type: 'x', w: 320, h: 480, size: 1000}]
      };
      seedMirror('thumbs', 'photo' + photoId, {x: {type: 'x', downloaded: 1000, url: thumbUrl}});
      return {
        ...fixtures.storyItem,
        id,
        pFlags: {pinned: true, out: true, public: true},
        views: {_: 'storyViews', pFlags: {}, views_count: 25 + id},
        albums: [101],
        media: {_: 'messageMediaPhoto', pFlags: {}, photo}
      };
    };

    const selfStories = [makeStory(1), makeStory(2)];
    const otherStories = [makeStory(3)];
    const albums = [
      {_: 'storyAlbum', album_id: 101, title: 'Highlights'},
      {_: 'storyAlbum', album_id: 102, title: 'Travel'}
    ];

    getMockManagers().override({
      apiFileManager: {downloadMediaURL: () => thumbUrl},
      appStoriesManager: {
        getStealthMode: () => ({_: 'storiesStealthMode'}),
        getPinnedStories: () => ({stories: selfStories, count: selfStories.length}),
        getAlbumStories: (_peerId: number, albumId: number) => ({
          stories: albumId === 101 ? selfStories : [],
          count: albumId === 101 ? selfStories.length : 0
        }),
        getAlbums: () => albums,
        getPinnedStoriesCacheSnapshot: (): undefined => undefined,
        getAlbumStoriesCacheSnapshot: (): undefined => undefined,
        getStoryById: (_peerId: number, id: number) => [...selfStories, ...otherStories].find((story) => story.id === id),
        getStoriesById: (_peerId: number, ids: number[]) => [...selfStories, ...otherStories].filter((story) => ids.includes(story.id)),
        hasRights: () => true,
        hasRightsMany: () => true,
        getPeerStoriesRemoval: () => 'remove'
      },
      appPeersManager: {
        getPeerUsername: () => 'sandbox_me'
      }
    });

    const root = document.createElement('div');
    root.className = 'chat-folders-container my-stories-container';
    root.style.cssText = 'position:fixed;inset:0;background:var(--surface-color);display:flex;flex-direction:column;width:100%;max-width:420px;margin:0 auto;';
    const header = document.createElement('div');
    header.className = 'sidebar-header';
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:8px 16px;height:56px;position:relative;';
    const foldInto = document.createElement('div');
    foldInto.style.cssText = 'width:40px;height:40px;';
    const listenerSetter = new ListenerSetter();
    const menuBtn = ButtonMenuToggle({
      direction: 'bottom-left',
      listenerSetter,
      buttons: profileStoriesButtonMenu({
        peerId: fixtures.SELF_PEER_ID,
        slider: {} as any,
        verify: () => true,
        canEdit: () => true
      })
    });
    menuBtn.id = 'sn-albums-more';
    header.append(foldInto, menuBtn);

    const listWrap = document.createElement('div');
    listWrap.style.cssText = 'height:96px;position:relative;overflow:visible;';
    const scrollable = new Scrollable(undefined);
    scrollable.container.classList.add('search-super-content-stories');
    scrollable.container.style.cssText = 'flex:1;position:relative;overflow-y:auto;';
    root.append(header, listWrap, scrollable.container);
    document.body.append(root);

    const middleware = getMiddleware().get();
    const listEl: HTMLElement = runWithHotReloadGuard(() => wrapSolidComponent(() => StoriesList({
      peers: [
        {peerId: fixtures.SELF_PEER_ID, stories: selfStories, index: 0, count: selfStories.length},
        {peerId: fixtures.CONTACT_PEER_ID, stories: otherStories, index: 0, count: otherStories.length}
      ],
      manualLoad: true,
      foldInto,
      setScrolledOn: root,
      getScrollable: () => scrollable.container,
      listenWheelOn: root
    }), middleware));
    listWrap.append(listEl);
    listEl.querySelector<HTMLElement>('[class*="ListItem"][role="button"]')?.click();

    let profileResult: any;
    const profileEl = runWithHotReloadGuard(() => wrapSolidComponent(() => {
      profileResult = StoriesProfileList({
        peerId: fixtures.SELF_PEER_ID,
        pinned: true,
        scrollable,
        listenerSetter,
        withSelection: true
      });
      return profileResult.render;
    }, middleware));
    scrollable.append(profileEl);
    await profileResult.actions.load();
  });

  await page.locator('[role="tab"][data-value="101"]').waitFor({timeout: 5_000});
}

const flows: Flow[] = [{
  name: 'photo editor',
  query: '&a11y=1',
  setup: (page) => openEditor(page, 'newMedia'),
  steps: [
    {item: 'editor-adjustments'},
    editorTab('editor-crop', 'MediaEditor.Tab.Crop'),
    editorTab('editor-text', 'MediaEditor.Tab.Text'),
    {item: 'editor-text-layer', act: async(page) => {
      await clickKey(page, 'MediaEditor.AddTextLayer');
      await page.keyboard.type('Hello');
    }},
    {item: 'editor-layer-actions', act: (page) => clickKey(page, 'MediaEditor.LayerActions')},
    {item: 'editor-custom-color', act: async(page) => {
      await clickKey(page, 'MediaEditor.MoveRight');
      await clickKey(page, 'MediaEditor.CustomColor');
    }},
    editorTab('editor-draw', 'MediaEditor.Tab.Draw'),
    editorTab('editor-stickers', 'MediaEditor.Tab.Stickers'),
    {item: 'editor-discard', act: (page) => clickKey(page, 'Close'), surface: '.popup'}
  ]
}, {
  name: 'video editor',
  query: '&a11y=1',
  // the narrow layout's tool panel covers the video's controls
  viewports: ['desktop'],
  setup: (page) => openEditor(page, 'newMedia/video'),
  steps: [
    {item: 'editor-video'},
    {item: 'editor-video-muted', act: (page) => clickKey(page, 'Call.Mute')}
  ]
}, {
  ...storiesFlow('self'),
  steps: [
    ...storiesFlow('self').steps,
    {item: 'stories-self-delete', act: async(page) => {
      await page.keyboard.press('Escape');
      await clickKey(page, 'Delete');
    }, surface: '.popup'}
  ]
},
storiesFlow('channel'),
storiesFlow('megagroup'), {
  name: 'rtmp live stream viewer',
  query: '&a11y=1',
  setup: (page) => openRtmpViewer(page),
  steps: [
    {item: 'rtmp-admin-failed'}
  ]
}, {
  name: 'stories self details',
  setup: (page) => openCustomStories(page, {
    peer: 'self',
    photoId: '900200',
    hasRights: true,
    stories: [{
      id: 1,
      dateOffset: 10,
      pFlags: {out: true, public: true},
      caption: 'Fresh story ✨',
      hasStickers: true,
      entities: [{_: 'messageEntityCustomEmoji', offset: 12, length: 1, document_id: '5001'}],
      views: {_: 'storyViews', pFlags: {}, views_count: 0},
      music: {
        _: 'document',
        id: '6001',
        access_hash: '1',
        file_reference: new Uint8Array(),
        date: 0,
        mime_type: 'audio/mpeg',
        size: 1024,
        dc_id: 2,
        type: 'audio',
        pFlags: {},
        attributes: [{_: 'documentAttributeAudio', pFlags: {}, duration: 180, title: 'Midnight City', performer: 'Sandbox Band'}]
      }
    }],
    attachedSetsByPhotoId: {
      '9002001': [{id: '7001', title: 'Cool Stickers'}]
    },
    emojiDocs: {
      '5001': {setId: '8001', title: 'Sparkle Emoji', emoji: '✨'}
    }
  }),
  steps: [
    {item: 'stories-self-now'},
    {item: 'stories-self-packs-one', act: (page) => clickKey(page, 'MultiAccount.More')},
    {item: 'stories-self-music', act: async(page) => {
      await closeActiveMenu(page);
      await page.getByText('Midnight City').click({timeout: 5_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 5_000});
    }}
  ]
}, {
  name: 'stories self views and packs',
  setup: (page) => openCustomStories(page, {
    peer: 'self',
    photoId: '900200',
    hasRights: true,
    stories: [{
      id: 2,
      dateOffset: 300,
      pFlags: {out: true, public: true, pinned: true},
      caption: 'Two packs ✨🔥',
      hasStickers: true,
      entities: [
        {_: 'messageEntityCustomEmoji', offset: 10, length: 1, document_id: '5001'},
        {_: 'messageEntityCustomEmoji', offset: 11, length: 2, document_id: '5002'}
      ],
      views: {_: 'storyViews', pFlags: {}, views_count: 42, reactions_count: 5, forwards_count: 2}
    }],
    attachedSetsByPhotoId: {
      '9002002': [{id: '7001', title: 'Cool Stickers'}, {id: '7002', title: 'More Stickers'}]
    },
    emojiDocs: {
      '5001': {setId: '8001', title: 'Sparkle Emoji', emoji: '✨'},
      '5002': {setId: '8002', title: 'Flame Emoji', emoji: '🔥'}
    }
  }),
  steps: [
    {item: 'stories-self-views'},
    {item: 'stories-self-packs-many', act: (page) => clickKey(page, 'MultiAccount.More')}
  ]
}, {
  name: 'stories user viewer',
  setup: (page) => openCustomStories(page, {
    peer: 'private',
    photoId: '900300',
    premium: true,
    seenStoryReactions: true,
    canTranslate: true,
    isMuted: true,
    isSubscribed: true,
    stealthActive: true,
    stories: [{
      id: 1,
      pFlags: {close_friends: true},
      caption: 'Hola amigos, esta es una historia muy bonita para traducir ahora mismo',
      media_areas: [{
        _: 'mediaAreaGeoPoint',
        pFlags: {},
        coordinates: {_: 'mediaAreaCoordinates', x: 25, y: 35, w: 20, h: 10, rotation: 0},
        geo: {_: 'geoPoint', pFlags: {}, long: 2.3522, lat: 48.8566, access_hash: '1'}
      }, {
        _: 'mediaAreaChannelPost',
        pFlags: {},
        coordinates: {_: 'mediaAreaCoordinates', x: 50, y: 50, w: 24, h: 12, rotation: 0},
        channel_id: 888002,
        msg_id: 1
      }, {
        _: 'mediaAreaStarGift',
        pFlags: {},
        coordinates: {_: 'mediaAreaCoordinates', x: 75, y: 65, w: 20, h: 10, rotation: 0},
        slug: 'sandbox-gift-1'
      }]
    }]
  }),
  steps: [
    {item: 'stories-user-close-friends', act: (page) => clickKey(page, 'PrivacyTitle')},
    ...['location', 'post', 'gift'].map((name, index) => ({
      item: `stories-user-area-${name}`,
      act: async(page: Page) => {
        await dismissStoryHint(page);
        await page.locator('[class*="ViewerStoryMediaArea"][role="button"]').nth(index).click({timeout: 5_000});
      }
    })),
    {item: 'stories-user-menu-archive', act: async(page) => {
      await dismissStoryHint(page);
      await clickKey(page, 'MultiAccount.More');
    }},
    {item: 'stories-user-translate', act: async(page) => {
      await clickKey(page, 'TranslateMessage');
      await page.waitForTimeout(400);
      await clickKey(page, 'MultiAccount.More');
    }},
    {item: 'stories-user-stealth-active', act: async(page) => {
      await clickKey(page, 'Stories.StealthMode.View');
      await waitForKey(page, 'Story.ToastStealthModeActiveTitle');
    }},
    {item: 'stories-user-stealth-activated', act: async(page) => {
      await page.evaluate(() => (window as any).__snStoryState.stealthActive = false);
      await clickKey(page, 'MultiAccount.More');
      await clickKey(page, 'Stories.StealthMode.View');
      await clickKey(page, 'Stories.StealthMode.Button');
      await waitForKey(page, 'Stories.StealthMode.Activated.Title');
    }}
  ]
}, {
  name: 'stories user reaction hint',
  viewports: ['desktop'],
  setup: (page) => openCustomStories(page, {
    peer: 'private',
    photoId: '900310',
    pause: false,
    seenStoryReactions: false,
    stories: [{id: 1, pFlags: {public: true}, caption: ''}]
  }),
  steps: [
    {item: 'stories-user-reactions-hint', surface: '.tooltip', act: async(page) => {
      await waitForKey(page, 'Story.ReactionsHint.RightClick', 6_000);
    }}
  ]
}, {
  name: 'stories user replies',
  setup: (page) => openCustomStories(page, {
    peer: 'private',
    photoId: '900310',
    seenStoryReactions: true,
    stories: [{id: 1, pFlags: {public: true}, caption: ''}]
  }),
  steps: [
    {item: 'stories-user-reply-reactions', act: focusStoryReply},
    {item: 'stories-user-reaction-sent', surface: '.quiz-hint', act: async(page) => {
      await page.locator('.btn-menu-reactions-container.is-visible .btn-menu-reactions-reaction').nth(2).click({timeout: 4_000});
      await waitForKey(page, 'Story.Tooltip.ReactionSent');
    }},
    {item: 'stories-user-message-sent', surface: '.quiz-hint', act: async(page) => {
      await page.locator('.stories-input .input-message-input').first().focus({timeout: 5_000});
      await page.keyboard.type('Nice story!');
      await page.keyboard.press('Enter');
      await waitForKey(page, 'Story.Tooltip.MessageSent');
    }}
  ]
}, {
  name: 'stories user privacy',
  setup: (page) => openCustomStories(page, {
    peer: 'private',
    photoId: '900320',
    peerHidden: true,
    seenStoryReactions: true,
    stories: [{id: 2, pFlags: {contacts: true}, caption: 'Contacts only'}]
  }),
  steps: [
    {item: 'stories-user-contacts', act: (page) => clickKey(page, 'PrivacyTitle')},
    {item: 'stories-user-menu-unarchive', act: async(page) => {
      await dismissStoryHint(page);
      await clickKey(page, 'MultiAccount.More');
    }}
  ]
}, {
  name: 'stories user selected contacts',
  setup: (page) => openCustomStories(page, {
    peer: 'private',
    photoId: '900320',
    removal: 'remove',
    seenStoryReactions: true,
    stories: [{id: 3, pFlags: {selected_contacts: true}, caption: 'Selected friends'}]
  }),
  steps: [
    {item: 'stories-user-selected-contacts', act: async(page) => {
      await clickKey(page, 'PrivacyTitle');
      await waitForKey(page, 'StorySelectedContactsHint');
    }},
    {item: 'stories-user-menu-remove', act: async(page) => {
      await dismissStoryHint(page);
      await clickKey(page, 'MultiAccount.More');
    }}
  ]
}, {
  name: 'stories user unsupported media',
  setup: (page) => openCustomStories(page, {
    peer: 'private',
    photoId: '900320',
    stories: [{id: 4, dateOffset: 10800, pFlags: {public: true}, unsupported: true, caption: ''}]
  }),
  steps: [{item: 'stories-user-cant-reply'}]
}, {
  name: 'stories video',
  setup: (page) => openCustomStories(page, {
    peer: 'private',
    photoId: '900400',
    withVideo: true,
    pause: false,
    premium: true,
    highQuality: false,
    seenStorySound: false,
    seenStoryReactions: true,
    stories: [{
      id: 1,
      video: true,
      duration: 12,
      pFlags: {public: true},
      caption: 'Video with sound'
    }, {
      id: 2,
      video: true,
      noSound: true,
      duration: 12,
      pFlags: {public: true},
      caption: 'Muted video'
    }]
  }),
  steps: [
    {item: 'stories-video-sound', surface: '.tooltip', act: async(page) => {
      await waitForKey(page, 'Story.SoundTooltip', 8_000);
    }},
    {item: 'stories-video-menu-hd', act: async(page) => {
      await pauseIfPlaying(page);
      await clickKey(page, 'MultiAccount.More');
    }},
    {item: 'stories-video-toast-hd', surface: '.quiz-hint', act: async(page) => {
      await clickKey(page, 'Story.ContextMenuHD');
      await waitForKey(page, 'Story.ToastQualityHD.Title');
    }},
    {item: 'stories-video-menu-sd', act: (page) => clickKey(page, 'MultiAccount.More')},
    {item: 'stories-video-toast-sd', surface: '.quiz-hint', act: async(page) => {
      await clickKey(page, 'Story.ContextMenuSD');
      await waitForKey(page, 'Story.ToastQualitySD.Title');
    }},
    {item: 'stories-video-nosound', surface: '.tooltip', act: async(page) => {
      await page.keyboard.press('ArrowRight');
      await page.locator('[class*="noSound"]').first().click({timeout: 5_000});
      await waitForKey(page, 'Story.NoSound');
    }}
  ]
}, {
  name: 'stories touch hints',
  viewports: ['mobile'],
  beforePrepare: (page) => page.addInitScript(() => {
    (window as any).ontouchstart = null;
  }),
  setup: (page) => openCustomStories(page, {
    peer: 'private',
    photoId: '900500',
    withVideo: true,
    pause: false,
    seenStoryReactions: false,
    seenStorySound: true,
    stories: [{
      id: 1,
      video: true,
      duration: 12,
      pFlags: {public: true},
      caption: 'Touch video story'
    }]
  }),
  steps: [
    {item: 'stories-touch-reactions-hint', surface: '.tooltip', act: async(page) => {
      await waitForKey(page, 'Story.ReactionsHint.LongTap', 8_000);
    }},
    {item: 'stories-touch-slide-to-seek', act: async(page) => {
      await dismissStoryHint(page);
      await page.evaluate(() => {
        const target = document.querySelector<HTMLElement>('[class*="ViewerStoryContent"]');
        if(!target) return;
        const rect = target.getBoundingClientRect();
        const touch = new Touch({
          identifier: 1,
          target,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2
        });
        const TouchEventCtor = window.TouchEvent;
        target.dispatchEvent(new TouchEventCtor('touchstart', {bubbles: true, cancelable: true, touches: [touch], targetTouches: [touch], changedTouches: [touch]}));
      });
      await waitForKey(page, 'Story.SlideToSeek');
    }}
  ]
}, {
  name: 'stories channel posts',
  setup: (page) => openCustomStories(page, {
    peer: 'channel',
    photoId: '900600',
    hasRights: true,
    stories: [
      {id: 1, pFlags: {public: true}, caption: 'Unpinned channel story'},
      {id: 2, pFlags: {public: true, pinned: true}, caption: 'Pinned channel story'}
    ]
  }),
  steps: [
    {item: 'stories-channel-save-posts', act: (page) => clickKey(page, 'MultiAccount.More')},
    {item: 'stories-channel-remove-posts', act: async(page) => {
      await closeActiveMenu(page);
      await page.keyboard.press('ArrowRight');
      await clickKey(page, 'MultiAccount.More');
    }}
  ]
}, {
  name: 'stories megagroup reply',
  setup: (page) => openCustomStories(page, {
    peer: 'megagroup',
    photoId: '900700',
    replyMode: {mode: 'reply'},
    stories: [{id: 1, pFlags: {public: true}, caption: ''}]
  }),
  steps: [
    {item: 'stories-group-reply-reactions', act: focusStoryReply}
  ]
}, {
  name: 'stories megagroup boost lock',
  setup: (page) => openCustomStories(page, {
    peer: 'megagroup',
    photoId: '900800',
    replyMode: {mode: 'boost', boostsNeeded: 3},
    stories: [{id: 1, pFlags: {public: true}, caption: 'Boost to comment'}]
  }),
  steps: [
    {item: 'stories-group-comments-restricted'},
    {item: 'stories-group-boost-unrestrict', act: (page) => clickKey(page, 'Story.CommentsRestricted'), surface: '.popup'}
  ]
}, {
  name: 'stories list and albums',
  setup: (page) => mountStoriesListAndAlbums(page),
  steps: [
    {item: 'stories-list-self-menu', act: async(page) => {
      await page.locator('[class*="ListItem"][role="button"]').first().click({button: 'right', timeout: 5_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 3_000});
    }},
    {item: 'stories-albums-bar', act: (page) => closeActiveMenu(page)},
    {item: 'stories-albums-header-menu', act: async(page) => {
      await page.locator('#sn-albums-more').click({timeout: 4_000});
    }},
    {item: 'stories-albums-chip-menu', act: async(page) => {
      await closeActiveMenu(page);
      await page.locator('[role="tab"][data-value="101"]').click({button: 'right', timeout: 4_000});
    }},
    {item: 'stories-albums-item-menu', act: async(page) => {
      await closeActiveMenu(page);
      await page.locator('[role="tab"][data-value="101"]').click({timeout: 4_000});
      await page.locator('.search-super-item').last().click({button: 'right', timeout: 5_000});
    }},
    {item: 'stories-albums-empty', act: async(page) => {
      await closeActiveMenu(page);
      await page.locator('[role="tab"][data-value="102"]').click({timeout: 4_000});
    }}
  ]
}];

defineFlows({runner: 'media', surface: 'media', flows});
