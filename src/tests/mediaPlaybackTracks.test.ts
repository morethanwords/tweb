// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mirror = vi.hoisted(() => new Map<string, any>());
const savedMusic = vi.hoisted(() => [1, 2].map((id) => ({_: 'document', id: 'saved' + id, type: 'audio', mime_type: 'audio/mpeg', attributes: [] as any[]})));

vi.mock('@lib/apiManagerProxy', () => ({default: {
  getCacheContext: (doc: {id: DocId}) => ({url: 'blob:' + doc.id}),
  getMessageByPeerOrScheduled: (peerId: PeerId, mid: number, isScheduled?: boolean) => {
    return mirror.get(`${peerId}_${isScheduled ? 'scheduled' : 'history'}_${mid}`);
  },
  getMessageFromStorage: (key: string, mid: number) => mirror.get(`${key}_${mid}`)
}}));
vi.mock('@lib/rootScope', async() => ({default: Object.assign(new (await import('@helpers/eventListenerBase')).default(), {
  managers: {
    appSavedMusicManager: {
      getSavedMusic: async(_userId: UserId, offset: number, limit?: number) => ({
        count: savedMusic.length,
        documents: savedMusic.slice(offset, limit && offset + limit)
      })
    },
    appPeersManager: {getOutputPeer: async(): Promise<any> => ({_: 'inputPeerSelf'})}
  }
})}));
vi.mock('@helpers/objectUrl', () => ({pinObjectURL: () => () => {}}));
vi.mock('@lib/appDownloadManager', () => ({default: {downloadMediaURL: () => Promise.resolve()}}));
vi.mock('@components/animationIntersector', () => ({default: {toggleMediaPause: () => {}}}));
vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => 'Alice'}));

import {AppMediaPlaybackController, MediaItem, MediaListLoader, MediaListLoaderFactory} from '@components/appMediaPlaybackController';
import ListLoader from '@helpers/listLoader';
import SearchListLoader from '@helpers/searchListLoader';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import type {Message} from '@layer';
import {NULL_PEER_ID} from '@appManagers/constants';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {constructPlaybackController} from '@/tests/helpers/playbackController';
import rootScope from '@lib/rootScope';
import createFakeAudioMessage, {allocateFakeAudioMid} from '@components/wrappers/fakeAudioMessage';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';

const PEER_ID = 1000001 as PeerId;
const MIDS = [10, 20, 30];

const documentMessage = (mid: number, document: {id: string, type: string | undefined, mime_type: string}, editDate?: number) => ({
  _: 'message',
  mid,
  peerId: PEER_ID,
  fromId: PEER_ID,
  ...(editDate ? {edit_date: editDate} : {}),
  pFlags: {},
  media: {
    _: 'messageMediaDocument',
    pFlags: {},
    document: {_: 'document', attributes: [], ...document}
  }
} as any as Message.message);

const voiceMessage = (mid: number) => documentMessage(mid, {id: '' + mid, type: 'voice', mime_type: 'audio/ogg'});

let controller: AppMediaPlaybackController;
let played: (number | undefined)[];
let rows: MiddlewareHelper[];

beforeEach(() => {
  played = [];
  rows = [];
  mirror.clear();
  MIDS.forEach((mid) => mirror.set(`${PEER_ID}_history_${mid}`, voiceMessage(mid)));

  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function(this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', {value: false, configurable: true});
    played.push(MIDS.find((mid) => controller.getMedia(PEER_ID, mid) === this));
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function(this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', {value: true, configurable: true});
    this.dispatchEvent(new Event('pause'));
  });

  controller = new AppMediaPlaybackController();
  constructPlaybackController(controller, async(id: DocId) => ({id}));
});

afterEach(() => {
  rows.forEach((row) => row.destroy());
  controller.resetForAccountSwitch();
  rootScope.cleanup();
  vi.restoreAllMocks();
});

const renderMessageRow = (message: Message.message, autoload = true) => {
  const row = getMiddleware();
  rows.push(row);
  const media = controller.addMedia({message, autoload, middleware: row.get()});
  return {row, media};
};

async function createPlaylist() {
  stubBrowserGlobals();
  const {SavedMusicListLoader} = await import('@components/sidebarRight/tabs/savedMusic');
  return new SavedMusicListLoader(PEER_ID);
}

async function renderSongRow(loader: Awaited<ReturnType<typeof createPlaylist>>, doc: typeof savedMusic[number], tab: MiddlewareHelper) {
  const message = await createFakeAudioMessage({doc: doc as any, peerId: PEER_ID, mid: loader.getFakeMid(doc.id), savedMusic: true});
  return controller.addMedia({message, autoload: true, middleware: tab.get()});
}

function openPlaylist(loader: Awaited<ReturnType<typeof createPlaylist>>, docId: DocId) {
  controller.setSearchContext({peerId: NULL_PEER_ID, inputFilter: {_: 'inputMessagesFilterEmpty'}, useSearch: false});
  controller.setTargets({peerId: PEER_ID, mid: loader.getFakeMid(docId)}, [], [], (options) => {
    loader.setOptions(options);
    return loader;
  });
}

const openList = (current: number, previous: number[], next: number[]) => {
  controller.setSearchContext({
    peerId: PEER_ID,
    inputFilter: {_: 'inputMessagesFilterRoundVoice'},
    useSearch: false
  });
  const item = (mid: number) => ({peerId: PEER_ID, mid});
  controller.setTargets(item(current), previous.map(item), next.map(item));
};

describe('playback during a call', () => {
  it.each(['audio', 'voice', 'round'])('resumes only a playing %s at the same position', async(type) => {
    const {media} = renderMessageRow(documentMessage(10, {type, id: '10', mime_type: 'audio/ogg'}));
    await media.play();
    media.currentTime = 17;
    rootScope.dispatchEvent('media_call', true);
    expect(media.paused).toBe(true);
    rootScope.dispatchEvent('media_call', false);
    expect(media.paused).toBe(false);
    expect(media.currentTime).toBe(17);

    media.pause();
    rootScope.dispatchEvent('media_call', true);
    rootScope.dispatchEvent('media_call', false);
    expect(media.paused).toBe(true);
  });

  it.each(['manual pause', 'stop', 'other tab', 'account switch'])('does not undo a %s', async(action) => {
    const {media} = renderMessageRow(voiceMessage(10));
    await media.play();
    rootScope.dispatchEvent('media_call', true);
    if(action === 'manual pause') {
      await media.play();
      media.pause();
    } else if(action === 'stop') controller.browserStop({action: 'stop'});
    else if(action === 'other tab') rootScope.dispatchEvent('media_play');
    else controller.resetForAccountSwitch();
    rootScope.dispatchEvent('media_call', false);
    expect(media.paused).toBe(true);
  });
});

describe('a track that failed to load', () => {
  let loads: HTMLMediaElement[];

  beforeEach(() => {
    loads = [];
    // as the browser does: the error, the place and the speed go, and it is paused
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function(this: HTMLMediaElement) {
      loads.push(this);
      setState(this, {error: null, currentTime: 0, playbackRate: 1, paused: true});
    });
  });

  const setState = (media: HTMLMediaElement, state: Record<string, unknown>) => {
    for(const key in state) {
      Object.defineProperty(media, key, {value: state[key], configurable: true, writable: true});
    }
  };

  // the browser leaves a failed media not paused
  const fail = (media: HTMLMediaElement, code: number) => {
    setState(media, {error: {code, message: ''}});
    media.dispatchEvent(new Event('error'));
  };

  const playFailed = (code: number) => {
    const {media} = renderMessageRow(voiceMessage(10));
    openList(10, [], [20]);
    media.play();
    setState(media, {currentTime: 42, playbackRate: 1.5});
    fail(media, code);
    return media;
  };

  it('stops counting as playing, and the next press plays it on from the same place at the same speed', () => {
    const media = playFailed(2);
    expect(media.paused).toBe(true);
    expect(controller.getPlayingMedia()).toBe(media);
    expect(loads).toEqual([]);

    controller.toggle();
    expect(loads).toEqual([media]);
    expect(media.paused).toBe(false);
    expect(media.currentTime).toBe(42);
    expect(media.playbackRate).toBe(1.5);

    controller.toggle();
    controller.toggle();
    expect(loads).toEqual([media]);
  });

  it('is loaded once for a press, one that cannot be played at all too', () => {
    const media = playFailed(4);
    controller.toggle();
    fail(media, 4);
    expect(loads).toEqual([media]);
    expect(media.paused).toBe(true);
  });

  it('is loaded again when the list comes to it', () => {
    const {media: next} = renderMessageRow(voiceMessage(20));
    fail(next, 4);
    const {media} = renderMessageRow(voiceMessage(10));
    openList(10, [], [20]);
    media.play();

    controller.next();
    expect(loads).toEqual([next]);
    expect(played).toEqual([10, 20]);
  });
});

describe('the playback list goes on to the tracks its rows let go of', () => {
  const renderRow = (mid: number) => renderMessageRow(voiceMessage(mid));

  const playOnAfterRowsGo = (first: ReturnType<typeof renderRow>, second: ReturnType<typeof renderRow>) => {
    first.media.play();
    first.row.destroy();
    second.row.destroy();

    expect(() => controller.next()).not.toThrow();
    expect(played).toEqual([10, 20]);
  };

  it('goes on to the next voice message after the chat it was opened in is closed', async() => {
    const first = renderRow(10);
    const second = renderRow(20);

    openList(10, [], [20]);
    playOnAfterRowsGo(first, second);
    const next = controller.getMedia(PEER_ID, 20);
    expect(next).toBeDefined();
    expect(controller.getPlayingMedia()).toBe(next);
    await vi.waitFor(() => expect(next!.src).toBe('blob:20'));

    controller.stop(undefined, true);
    expect(controller.getMedia(PEER_ID, 20)).toBeUndefined();
  });

  it('goes back to a voice message whose row was scrolled out of the chat', () => {
    const first = renderRow(10);
    const second = renderRow(20);

    openList(20, [10], []);
    second.media.play();

    first.row.destroy();

    expect(() => controller.previous()).not.toThrow();
    expect(played).toEqual([20, 10]);
  });

  it('goes on to a voice message the list loaded, after the row it was rendered in went', async() => {
    const first = renderRow(10);
    const second = renderRow(20);

    let loader: ListLoader<MediaItem, Message.message>;
    const loaderFactory: MediaListLoaderFactory = (options) => {
      loader = new ListLoader<MediaItem, Message.message>({
        ...options,
        loadMore: async(_anchor, older) => ({count: 1, items: older ? [voiceMessage(20)] : []})
      });
      return Object.assign(loader, {
        goRound: (length: number, dispatchJump?: boolean) => loader.go(length, dispatchJump),
        getPrevious: () => loader.previous,
        getNext: () => loader.next,
        cleanup: () => {},
        setCurrent: (item: MediaItem) => loader.current = item
      }) as any as MediaListLoader;
    };

    controller.setSearchContext({
      peerId: PEER_ID,
      inputFilter: {_: 'inputMessagesFilterRoundVoice'}
    });
    controller.setTargets({peerId: PEER_ID, mid: 10}, undefined, undefined, loaderFactory);
    await vi.waitFor(() => expect(loader.next).toEqual([{peerId: PEER_ID, mid: 20}]));
    playOnAfterRowsGo(first, second);
  });

  it.each([
    ['the message it goes on to is gone', () => mirror.delete(`${PEER_ID}_history_20`)],
    ['an edit put a file that does not play in the message it goes on to', () => {
      mirror.set(`${PEER_ID}_history_20`, documentMessage(20, {id: 'pdf', type: undefined, mime_type: 'application/pdf'}, 100));
    }]
  ])('ends the list when %s', (_, change) => {
    const first = renderRow(10);
    const second = renderRow(20);
    const stopped = vi.fn();
    controller.addEventListener('stop', stopped);

    openList(10, [], [20]);
    first.media.play();

    second.row.destroy();
    change();

    expect(() => controller.next()).not.toThrow();
    expect(played).toEqual([10]);
    expect(stopped).toHaveBeenCalled();
    expect(controller.getPlayingMedia()).toBeUndefined();
    expect(controller.getMedia(PEER_ID, 20)).toBeUndefined();
  });

  it('goes on through the saved music after its tab is closed', async() => {
    const loader = await createPlaylist();
    const second = {peerId: PEER_ID, mid: loader.getFakeMid(savedMusic[1].id)};

    const tab = getMiddleware();
    rows.push(tab);
    const [firstMedia] = await Promise.all(savedMusic.map((doc) => renderSongRow(loader, doc, tab)));

    openPlaylist(loader, savedMusic[0].id);
    await vi.waitFor(() => expect(loader.getNext()).toEqual([second]));
    firstMedia.play();

    tab.destroy();

    expect(() => controller.next()).not.toThrow();
    expect(controller.getPlayingDetails()?.doc.id).toBe('saved2');
  }, 60_000); // * the tab's module graph takes long to load
});

describe('a message whose file an edit replaced', () => {
  const SENT = 'sent';
  const EDITED = 'edited';
  const MID = 10;

  const musicMessage = (docId: string, mid = MID) => {
    return documentMessage(mid, {id: docId, type: 'audio', mime_type: 'audio/mpeg'}, docId === EDITED ? 100 : undefined);
  };

  const renderRow = (docId: string, autoload?: boolean) => renderMessageRow(musicMessage(docId), autoload);

  it('plays the new file in the row of the edited message', async() => {
    const old = renderRow(SENT);
    const edited = renderRow(EDITED);
    old.row.destroy();

    await vi.waitFor(() => expect(edited.media.src).toBe('blob:' + EDITED));
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);
  });

  it('leaves the old file to a row that still shows it, until that row goes', async() => {
    const old = renderRow(SENT);
    const listed = renderRow(SENT);
    expect(listed.media).toBe(old.media);

    const edited = renderRow(EDITED);
    old.row.destroy();

    expect(listed.media.isConnected).toBe(true);
    await vi.waitFor(() => expect(listed.media.src).toBe('blob:' + SENT));
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);

    listed.row.destroy();
    expect(listed.media.isConnected).toBe(false);
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);
  });

  it('loads the old file for a row that still shows it, when it never loaded it', async() => {
    const old = renderRow(SENT, false);
    const listed = renderRow(SENT, false);
    const edited = renderRow(EDITED, false);
    old.row.destroy();

    controller.resolveWaitingForLoadMedia(PEER_ID, MID, false, undefined, listed.media);
    await vi.waitFor(() => expect(listed.media.src).toBe('blob:' + SENT));
    expect(edited.media.src).toBe('');
    controller.resolveWaitingForLoadMedia(PEER_ID, MID, false, undefined, edited.media);
    await vi.waitFor(() => expect(edited.media.src).toBe('blob:' + EDITED));
  });

  it('plays the new file when a list goes on to the message after the edited bubble went', () => {
    mirror.set(`${PEER_ID}_history_${MID}`, musicMessage(EDITED));
    const previous = renderMessageRow(musicMessage('previous', 5));
    renderRow(SENT);
    const edited = renderRow(EDITED);

    openList(5, [], [MID]);
    previous.media.play();
    edited.row.destroy();

    expect(() => controller.next()).not.toThrow();
    expect(controller.getPlayingDetails()?.doc.id).toBe(EDITED);
  });

  it('loads the old file a list goes on to, when an edit replaces it before it loads', async() => {
    const previous = renderMessageRow(musicMessage('previous', 5));
    const listed = renderRow(SENT, false);

    openList(5, [], [MID]);
    previous.media.play();
    controller.next();
    expect(controller.getPlayingMedia()).toBe(listed.media);
    const edited = renderRow(EDITED, false);

    await vi.waitFor(() => expect(listed.media.src).toBe('blob:' + SENT));
    expect(edited.media.src).toBe('');
  });

  it('plays the old file a list goes on to after its row went, when an edit replaces it before it starts', async() => {
    mirror.set(`${PEER_ID}_history_${MID}`, musicMessage(SENT));
    const previous = renderMessageRow(musicMessage('previous', 5));
    const listed = renderRow(SENT, false);

    openList(5, [], [MID]);
    previous.media.play();
    listed.row.destroy();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function(this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', {value: false, configurable: true});
      setTimeout(() => this.dispatchEvent(new Event('play')), 0);
      return Promise.resolve();
    });
    controller.next();
    const next = controller.getMedia(PEER_ID, MID);
    expect(next).toBeDefined();

    mirror.set(`${PEER_ID}_history_${MID}`, musicMessage(EDITED));
    const edited = renderRow(EDITED, false);

    await vi.waitFor(() => expect(controller.getPlayingMedia()).toBe(next));
    await vi.waitFor(() => expect(next!.src).toBe('blob:' + SENT));
    expect(edited.media.src).toBe('');

    controller.stop(undefined, true);
    expect(next!.isConnected).toBe(false);
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);
  });

  it('does not bring the old file back from a copy of the message older than the edit', async() => {
    renderRow(SENT).row.destroy();
    const edited = renderRow(EDITED);

    const stale = controller.addMedia({message: musicMessage(SENT), autoload: false});

    expect(stale).toBe(edited.media);
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);
    await vi.waitFor(() => expect(edited.media.src).toBe('blob:' + EDITED));
  });

  it('does not bring the old file back from a copy of the same date as an edit that kept it', async() => {
    const sent = documentMessage(MID, {id: SENT, type: 'audio', mime_type: 'audio/mpeg'}, 50);
    const edited = documentMessage(MID, {id: EDITED, type: 'audio', mime_type: 'audio/mpeg'}, 50);
    const old = renderMessageRow(sent);
    mirror.set(`${PEER_ID}_history_${MID}`, edited);
    const row = renderMessageRow(edited);
    expect(row.media).not.toBe(old.media);
    old.row.destroy();

    const stale = controller.addMedia({message: sent, autoload: false});

    expect(stale).toBe(row.media);
    expect(controller.getMedia(PEER_ID, MID)).toBe(row.media);
    await vi.waitFor(() => expect(row.media.src).toBe('blob:' + EDITED));
  });

  it('does not undo a later edit that brought the first file back, from a copy of the message in between', async() => {
    const versionOf = (docId: string, editDate?: number) => documentMessage(MID, {id: docId, type: 'audio', mime_type: 'audio/mpeg'}, editDate);
    const listed = renderMessageRow(versionOf('first'), false);
    renderMessageRow(versionOf('first', 300), false);

    const between = controller.addMedia({message: versionOf('between', 200), autoload: false});

    expect(between).toBe(listed.media);
    controller.resolveWaitingForLoadMedia(PEER_ID, MID);
    await vi.waitFor(() => expect(listed.media.src).toBe('blob:first'));
  });

  it('lets the old file play on when it plays, and it goes once it stops', async() => {
    const old = renderRow(SENT);
    controller.setSearchContext({peerId: PEER_ID, inputFilter: {_: 'inputMessagesFilterMusic'}, useSearch: false});
    controller.setTargets({peerId: PEER_ID, mid: MID}, [], []);
    old.media.play();

    const edited = renderRow(EDITED, false);
    old.row.destroy();

    expect(controller.getPlayingMedia()).toBe(old.media);
    expect(old.media.paused).toBe(false);
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);

    controller.stop(undefined, true);
    expect(old.media.isConnected).toBe(false);
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);
    controller.resolveWaitingForLoadMedia(PEER_ID, MID);
    await vi.waitFor(() => expect(edited.media.src).toBe('blob:' + EDITED));
  });
});

describe('welcome messages', () => {
  const welcomeMessage = (mid: number, docId: string, editDate?: number) => {
    const message = documentMessage(mid, {id: docId, type: 'voice', mime_type: 'audio/ogg'}, editDate);
    message.pFlags.welcome_template = true;
    mirror.set(`${PEER_ID}_welcome_${mid}`, message);
    return message;
  };

  it('go on to the next welcome message after the chat that showed them is closed', () => {
    const first = renderMessageRow(welcomeMessage(10, 'welcome10'));
    const second = renderMessageRow(welcomeMessage(20, 'welcome20'));

    openList(10, [], [20]);
    first.media.play();
    first.row.destroy();
    second.row.destroy();

    controller.next();
    expect(controller.getPlayingDetails()?.doc.id).toBe('welcome20');
  });

  it('play the new file of a welcome message whose media was edited here', () => {
    const old = renderMessageRow(welcomeMessage(10, 'sent', 50));
    const edited = renderMessageRow(welcomeMessage(10, 'edited', 50));

    expect(edited.media).not.toBe(old.media);
    expect(controller.getMedia(PEER_ID, 10)).toBe(edited.media);
  });
});

describe('ids of locally built audio messages', () => {
  it('are one per song of a profile, whichever playlist of it asks and in whatever order', async() => {
    const first = await createPlaylist();
    const again = await createPlaylist();

    const firstIds = [first.getFakeMid('song1'), first.getFakeMid('song2')];
    const againIds = [again.getFakeMid('song2'), again.getFakeMid('song1')];

    expect(firstIds[0]).not.toBe(firstIds[1]);
    expect(againIds).toEqual([firstIds[1], firstIds[0]]);
  }, 60_000);

  it('differ from the music picker\'s', async() => {
    const playlist = await createPlaylist();

    const picked = allocateFakeAudioMid();

    expect(playlist.getFakeMid('song')).not.toBe(picked);
    expect(picked).toBeLessThan(0);
  }, 60_000);

  it('keep the playing song and its list when the playlist is opened again while it plays', async() => {
    const [song1, song2] = savedMusic;
    const first = await createPlaylist();
    const firstTab = getMiddleware();
    rows.push(firstTab);
    const [playing] = await Promise.all(savedMusic.map((doc) => renderSongRow(first, doc, firstTab)));
    openPlaylist(first, song1.id);
    await vi.waitFor(() => expect(first.getNext().length).toBe(1));
    playing.play();
    firstTab.destroy();

    const again = await createPlaylist();
    const secondTab = getMiddleware();
    rows.push(secondTab);
    expect(again.getFakeMid(song1.id)).toBe(controller.getPlayingDetails()?.message.mid);
    controller.holdMedia(playing, secondTab.get());
    const song2Row = await renderSongRow(again, song2, secondTab);

    expect(() => controller.next()).not.toThrow();
    expect(controller.getPlayingMedia()).toBe(song2Row);

    openPlaylist(again, song1.id);
    expect(playing.isConnected).toBe(true);
    playing.play();
    expect(controller.getPlayingMedia()).toBe(playing);
    await vi.waitFor(() => expect(again.getNext().length).toBe(1));
    expect(() => controller.next()).not.toThrow();
    expect(controller.getPlayingDetails()?.doc.id).toBe(song2.id);
  }, 60_000);
});

describe('the Stop key', () => {
  it('stops the track and leaves it in the player, for Play to start it over', () => {
    const {media} = renderMessageRow(voiceMessage(MIDS[0]));
    openList(MIDS[0], [], []);
    media.play();
    Object.defineProperty(media, 'currentTime', {value: 42, configurable: true, writable: true});
    const onClose = vi.fn();
    controller.addEventListener('stop', onClose);

    controller.browserStop({action: 'stop'});
    expect(media.paused).toBe(true);
    expect(media.currentTime).toBe(0);
    expect(onClose).not.toHaveBeenCalled();

    controller.browserPlay({action: 'play'});
    expect(played).toEqual([MIDS[0], MIDS[0]]);
  });
});

const songMessage = (mid: number) => documentMessage(mid, {id: 'song' + mid, type: 'audio', mime_type: 'audio/mpeg'});

test('Previous after the last song is over goes to the one before it', () => {
  const songs = MIDS.slice(0, 2).map(songMessage);
  const [, {media}] = songs.map((message) => renderMessageRow(message));
  openList(MIDS[1], [MIDS[0]], []);
  media.play();
  Object.defineProperties(media, {currentTime: {value: 180, writable: true}, ended: {value: true}});
  media.pause();
  controller['onEnded']();
  expect(controller.getPlayingMedia()).toBe(media);
  controller.previous();
  expect(played).toEqual([MIDS[1], MIDS[0]]);
});

describe('a song alone in its chat', () => {
  const song = documentMessage(MIDS[0], {id: 'song', type: 'audio', mime_type: 'audio/mpeg'});

  // a chat whose search for music finds this song alone, from whichever end it is read
  const searchManagers = {
    appMessagesIdsManager: {incrementMessageId: async(mid: number, increment: number) => mid + increment},
    appMessagesManager: {
      getHistory: async({offsetId, backLimit}: {offsetId?: number, backLimit?: number}) => {
        if(backLimit) await new Promise((resolve) => setTimeout(resolve, 20));
        const found = backLimit ? song.mid! >= (offsetId || 0) : !offsetId || song.mid! < offsetId;
        const messages = found ? [song] : [];
        return {count: 1, history: messages.map(({mid}) => mid), messages};
      },
      filterMessagesByInputFilterFromStorage: async(_filter: string, mids: number[]) => mids.includes(song.mid!) ? [song] : []
    }
  };

  it.each([
    ['plays again with Repeat all on', true, [MIDS[0], MIDS[0]]],
    ['stays in the player with it off', false, [MIDS[0]]]
  ])('%s', async(_name, round, expected) => {
    mirror.set(`${PEER_ID}_history_${song.mid}`, song);
    const {media} = renderMessageRow(song);
    let list: SearchListLoader<MediaItem> | undefined;
    controller.setSearchContext({peerId: PEER_ID, inputFilter: {_: 'inputMessagesFilterMusic'}, useSearch: true});
    controller.setTargets({peerId: PEER_ID, mid: song.mid!}, undefined, undefined, (options) => {
      return list = new SearchListLoader<MediaItem>({...options, managers: searchManagers as any});
    });
    media.play();
    // the search, read from the other end of the chat, has come round to the song
    await vi.waitFor(() => expect(list!.getPrevious(true).concat(list!.getNext(true)).map(({mid}) => mid)).toEqual([song.mid]));

    const onClose = vi.fn();
    controller.addEventListener('stop', onClose);
    controller.round = round;
    // as the browser does at the end of a track: it is paused by then
    media.pause();
    (controller as any).onEnded();

    expect(played).toEqual(expected);
    expect(onClose).not.toHaveBeenCalled();
    expect(controller.getPlayingMedia()).toBe(media);
    expect(media.paused).toBe(!round);
  });

  it('comes after the last one of two with Repeat all on', async() => {
    const songs = [MIDS[0], MIDS[1]].map(songMessage);
    songs.forEach((message) => mirror.set(`${PEER_ID}_history_${message.mid}`, message));
    const managers = {
      ...searchManagers,
      appMessagesManager: {
        getHistory: async({offsetId, backLimit}: {offsetId?: number, backLimit?: number}) => {
          const messages = songs.filter(({mid}) => backLimit ? mid! >= (offsetId || 0) : !offsetId || mid! < offsetId).reverse();
          return {count: songs.length, history: messages.map(({mid}) => mid), messages};
        },
        filterMessagesByInputFilterFromStorage: async(_filter: string, mids: number[]) => songs.filter(({mid}) => mids.includes(mid!))
      }
    };
    renderMessageRow(songs[0]);
    const {media} = renderMessageRow(songs[1]);
    let list: SearchListLoader<MediaItem> | undefined;
    controller.setSearchContext({peerId: PEER_ID, inputFilter: {_: 'inputMessagesFilterMusic'}, useSearch: true});
    controller.setTargets({peerId: PEER_ID, mid: songs[1].mid!}, undefined, undefined, (options) => {
      return list = new SearchListLoader<MediaItem>({...options, managers: managers as any});
    });
    media.play();
    await vi.waitFor(() => expect(list!.getPrevious(false).map(({mid}) => mid)).toEqual([MIDS[0]]));
    await vi.waitFor(() => expect(list!.getPrevious(true).length).toBeGreaterThan(1));
    expect(list!.getNext(true)).toEqual([]);

    controller.round = true;
    media.pause();
    (controller as any).onEnded();
    expect(played).toEqual([MIDS[1], MIDS[0]]);
  });

  it('is not taken for alone when the older songs failed to load and are known from the other end', async() => {
    const songs = [MIDS[1], MIDS[0]].map(songMessage);
    songs.forEach((message) => mirror.set(`${PEER_ID}_history_${message.mid}`, message));
    const managers = {
      ...searchManagers,
      appMessagesManager: {
        getHistory: async({offsetId, backLimit}: {offsetId?: number, backLimit?: number}) => {
          if(!backLimit) throw new Error('no network');
          const messages = songs.filter(({mid}) => mid! >= (offsetId || 0));
          return {count: songs.length, history: messages.map(({mid}) => mid), messages};
        },
        filterMessagesByInputFilterFromStorage: async(_filter: string, mids: number[]) => songs.filter(({mid}) => mids.includes(mid!))
      }
    };
    const {media} = renderMessageRow(songs[0]);
    renderMessageRow(songs[1]);
    let list: SearchListLoader<MediaItem> | undefined;
    controller.setSearchContext({peerId: PEER_ID, inputFilter: {_: 'inputMessagesFilterMusic'}, useSearch: true});
    controller.setTargets({peerId: PEER_ID, mid: songs[0].mid!}, undefined, undefined, (options) => {
      return list = new SearchListLoader<MediaItem>({...options, managers: managers as any});
    });
    media.play();
    await vi.waitFor(() => expect(list!.getNext(true).map(({mid}) => mid)).toContain(MIDS[0]));
    expect(list!.getNext(false).concat(list!.getPrevious(false))).toEqual([]);

    controller.round = true;
    media.pause();
    (controller as any).onEnded();
    expect(played).toEqual([MIDS[1], MIDS[0]]);
  });
});

describe('the media panel of the system', () => {
  afterEach(() => {
    delete (navigator as any).mediaSession;
    delete (globalThis as any).MediaMetadata;
  });

  it.each([
    ['sender', undefined, 'Alice'],
    ['author, not the one who forwarded it,', {_: 'messageFwdHeader', pFlags: {}, date: 0, from_name: 'Bob'}, 'Bob']
  ])('names the %s of a video message that has a thumbnail', async(_name, fwdFrom, title) => {
    const mediaSession: {metadata: {title: string, artwork: unknown[]} | null} = {metadata: null};
    Object.defineProperty(navigator, 'mediaSession', {value: mediaSession, configurable: true});
    (globalThis as any).MediaMetadata = class {
      constructor(init: object) {
        Object.assign(this, init);
      }
    };

    const message = documentMessage(MIDS[0], {id: 'round', type: 'round', mime_type: 'video/mp4'});
    (message as any).media.document.thumbs = [{_: 'photoSize', type: 'm', w: 320, h: 320, size: 1}];
    if(fwdFrom) (message as any).fwd_from = fwdFrom;
    const {media} = renderMessageRow(message);
    Object.defineProperty(media, 'readyState', {value: 4, configurable: true});
    openList(MIDS[0], [], []);
    media.play();

    await vi.waitFor(() => expect(mediaSession.metadata).toBeTruthy());
    expect(mediaSession.metadata!.title).toBe(title);
    expect(mediaSession.metadata!.artwork).toEqual([{src: 'blob:round', sizes: '320x320', type: 'image/jpeg'}]);
  });
});

describe('a play the browser refuses', () => {
  it('is no unhandled rejection, from the plate\'s button or a list going on to its next track', async() => {
    const {media} = renderMessageRow(voiceMessage(MIDS[0]), false);
    // Replace play directly because a spy can handle the rejection the test needs to observe.
    let refused = 0;
    media.play = () => (++refused, Promise.reject(new DOMException('interrupted', 'AbortError')));

    const unhandled = await collectUnhandledRejections(async() => {
      controller.toggle(true, media);
      openList(MIDS[0], [], []);
      controller.playItem({peerId: PEER_ID, mid: MIDS[0]});
    });

    expect(refused).toBe(2);
    expect(unhandled).toEqual([]);
  });
});

test('a track removed from the profile music does not make the list skip the one after the loaded ones', async() => {
  const initial = savedMusic.slice();
  onTestFinished(() => void savedMusic.splice(0, savedMusic.length, ...initial));
  savedMusic.push(...[3, 4, 5].map((id) => ({...savedMusic[0], id: 'saved' + id})));
  const loader = await createPlaylist();
  const shown: string[] = [];
  loader.onNewDocs = (docs) => shown.push(...docs.map((doc) => '' + doc.id));
  loader.setOptions({loadCount: 2, loadWhenLeft: 0});
  await loader.load(true);
  expect(shown).toEqual(['saved1', 'saved2']);

  savedMusic.shift();
  loader.onRemoved?.('saved1');
  await loader.load(true);
  expect(shown).toEqual(['saved1', 'saved2', 'saved3', 'saved4']);
  expect(loader.getNext().map((item) => item.mid)).not.toContain(loader.getFakeMid('saved1'));
});
