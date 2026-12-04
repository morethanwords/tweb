import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mirror = vi.hoisted(() => new Map<string, any>());
// * a profile's saved music: two songs
const savedMusic = vi.hoisted(() => [1, 2].map((id) => ({_: 'document', id: 'saved' + id, type: 'audio', mime_type: 'audio/mpeg', attributes: [] as any[]})));

// * nothing is downloaded: every file has its URL already, one of its own; the messages are the tab's mirror of them
vi.mock('@lib/apiManagerProxy', () => ({default: {
  getCacheContext: (doc: {id: DocId}) => ({url: 'blob:' + doc.id}),
  getMessageByPeerOrScheduled: (peerId: PeerId, mid: number, isScheduled?: boolean) => {
    return mirror.get(`${peerId}_${isScheduled ? 'scheduled' : 'history'}_${mid}`);
  },
  getMessageFromStorage: (key: string, mid: number) => mirror.get(`${key}_${mid}`)
}}));
// * the other tabs are not there to be told a track plays
vi.mock('@lib/rootScope', () => ({default: {
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => {},
  managers: {
    appSavedMusicManager: {
      getSavedMusic: async(_userId: UserId, offset: number) => ({count: savedMusic.length, documents: savedMusic.slice(offset)})
    },
    appPeersManager: {getOutputPeer: async(): Promise<any> => ({_: 'inputPeerSelf'})}
  }
}}));
vi.mock('@helpers/objectUrl', () => ({pinObjectURL: () => () => {}}));
vi.mock('@lib/appDownloadManager', () => ({default: {downloadMediaURL: () => Promise.resolve()}}));
vi.mock('@components/animationIntersector', () => ({default: {toggleMediaPause: () => {}}}));
vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => ''}));

import {AppMediaPlaybackController, MediaItem, MediaListLoader, MediaListLoaderFactory} from '@components/appMediaPlaybackController';
import ListLoader from '@helpers/listLoader';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import type {Message} from '@layer';
import {NULL_PEER_ID} from '@appManagers/constants';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {constructPlaybackController} from '@/tests/helpers/playbackController';
import createFakeAudioMessage, {allocateFakeAudioMid} from '@components/wrappers/fakeAudioMessage';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';

// * The player keeps a track per message, for the rows that show it (a chat's bubbles, a list of shared music).

const PEER_ID = 1000001 as PeerId;
const MIDS = [10, 20, 30];

const documentMessage = (mid: number, document: {id: string, type: string, mime_type: string}, editDate?: number) => ({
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
let played: number[];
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
  vi.restoreAllMocks();
});

// * a row of a message: the track is the player's, the row one of those that hold it
const renderMessageRow = (message: Message.message, autoload = true) => {
  const row = getMiddleware();
  rows.push(row);
  const media = controller.addMedia({message, autoload, middleware: row.get()});
  return {row, media};
};

// * a profile's playlist, as its tab makes one
async function createPlaylist() {
  stubBrowserGlobals();
  const {SavedMusicListLoader} = await import('@components/sidebarRight/tabs/savedMusic');
  return new SavedMusicListLoader(PEER_ID);
}

// * the tab's row of a song of the playlist: the song is a message the tab builds
async function renderSongRow(loader: Awaited<ReturnType<typeof createPlaylist>>, doc: typeof savedMusic[number], tab: MiddlewareHelper) {
  const message = await createFakeAudioMessage({doc: doc as any, peerId: PEER_ID, mid: loader.getFakeMid(doc.id), savedMusic: true});
  return controller.addMedia({message, autoload: true, middleware: tab.get()});
}

// * a click on a song of the tab: the list is the tab's
function openPlaylist(loader: Awaited<ReturnType<typeof createPlaylist>>, docId: DocId) {
  controller.setSearchContext({peerId: NULL_PEER_ID, inputFilter: {_: 'inputMessagesFilterEmpty'}, useSearch: false});
  controller.setTargets({peerId: PEER_ID, mid: loader.getFakeMid(docId)}, [], [], (options) => {
    loader.setOptions(options);
    return loader;
  });
}

// * a click on a row: the list is opened from the rows around it, as `audio.tsx` does
const openList = (current: number, previous: number[], next: number[]) => {
  controller.setSearchContext({
    peerId: PEER_ID,
    inputFilter: {_: 'inputMessagesFilterRoundVoice'},
    useSearch: false
  });
  const item = (mid: number) => ({peerId: PEER_ID, mid});
  controller.setTargets(item(current), previous.map(item), next.map(item));
};

// * A list plays on by itself (the next voice message when one ends, the player's arrows), from wherever it
// * was opened - after its chat is closed, or its rows were scrolled out of the chat. A row that goes lets go
// * of its track, but the list still goes on to that message: it plays it all the same.
describe('the playback list goes on to the tracks its rows let go of', () => {
  const renderRow = (mid: number) => renderMessageRow(voiceMessage(mid));

  // * the first one plays, its chat is closed meanwhile, and the list goes on to the second one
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
    expect(controller.getPlayingMedia()).toBe(next);
    // * and it is given its track
    await vi.waitFor(() => expect(next.src).toBe('blob:20'));

    // * nothing holds the track made again once it stops: it goes, as the rows' did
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

    // * the list reads the next one out of the history (a search) rather than off the rows around the click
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

    // * the tab's rows of its songs: the songs no chat holds, built by the tab
    const tab = getMiddleware();
    rows.push(tab);
    const [firstMedia] = await Promise.all(savedMusic.map((doc) => renderSongRow(loader, doc, tab)));

    openPlaylist(loader, savedMusic[0].id);
    await vi.waitFor(() => expect(loader.getNext()).toEqual([second]));
    firstMedia.play();

    // * the profile is closed while the first one plays
    tab.destroy();

    expect(() => controller.next()).not.toThrow();
    expect(controller.getPlayingDetails()?.doc.id).toBe('saved2');
  }, 60_000); // * the tab's module graph takes long to load
});

// * An edit can put another file in a message (a song replaced by the right one). The chat renders the edited
// * message anew while the old bubble is still there, and the new row asks the player for the message's track:
// * it gets the new file's, not the old file's under the same message id.
describe('a message whose file an edit replaced', () => {
  // * the file of the message as it was sent, and as an edit made it
  const SENT = 'sent';
  const EDITED = 'edited';
  const MID = 10;

  const musicMessage = (docId: string, mid = MID) => {
    return documentMessage(mid, {id: docId, type: 'audio', mime_type: 'audio/mpeg'}, docId === EDITED ? 100 : undefined);
  };

  const renderRow = (docId: string, autoload?: boolean) => renderMessageRow(musicMessage(docId), autoload);

  it('plays the new file in the row of the edited message', async() => {
    const old = renderRow(SENT);
    // * the edited message is rendered while the old bubble is still there, which goes after
    const edited = renderRow(EDITED);
    old.row.destroy();

    await vi.waitFor(() => expect(edited.media.src).toBe('blob:' + EDITED));
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);
  });

  it('leaves the old file to a row that still shows it, until that row goes', async() => {
    const old = renderRow(SENT);
    // * the message in a list of the chat's music too, which an edit does not render anew
    const listed = renderRow(SENT);
    expect(listed.media).toBe(old.media);

    const edited = renderRow(EDITED);
    old.row.destroy();

    // * the listed row's track is there to play
    expect(listed.media.isConnected).toBe(true);
    await vi.waitFor(() => expect(listed.media.src).toBe('blob:' + SENT));
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);

    listed.row.destroy();
    expect(listed.media.isConnected).toBe(false);
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);
  });

  it('loads the old file for a row that still shows it, when it never loaded it', async() => {
    // * music waits to be asked before it loads
    const old = renderRow(SENT, false);
    const listed = renderRow(SENT, false);
    const edited = renderRow(EDITED, false);
    old.row.destroy();

    // * the listed row is pressed: it asks for its own track
    controller.resolveWaitingForLoadMedia(PEER_ID, MID, false, undefined, listed.media);
    await vi.waitFor(() => expect(listed.media.src).toBe('blob:' + SENT));
    // * and not for the new file's, which waits for its own row
    expect(edited.media.src).toBe('');
    controller.resolveWaitingForLoadMedia(PEER_ID, MID, false, undefined, edited.media);
    await vi.waitFor(() => expect(edited.media.src).toBe('blob:' + EDITED));
  });

  it('plays the new file when a list goes on to the message after the edited bubble went', () => {
    mirror.set(`${PEER_ID}_history_${MID}`, musicMessage(EDITED));
    const previous = renderMessageRow(musicMessage('previous', 5));
    // * a list of the chat's music shows the message as it was, and is played from
    renderRow(SENT);
    const edited = renderRow(EDITED);

    openList(5, [], [MID]);
    previous.media.play();
    // * the chat is closed: the edited bubble goes, the list stays
    edited.row.destroy();

    expect(() => controller.next()).not.toThrow();
    expect(controller.getPlayingDetails()?.doc.id).toBe(EDITED);
  });

  it('loads the old file a list goes on to, when an edit replaces it before it loads', async() => {
    const previous = renderMessageRow(musicMessage('previous', 5));
    // * music waits to be asked before it loads
    const listed = renderRow(SENT, false);

    openList(5, [], [MID]);
    previous.media.play();
    controller.next();
    expect(controller.getPlayingMedia()).toBe(listed.media);
    // * the edit comes before the list asks the track it plays to load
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
    // * the chat is closed: the row goes, the list stays
    listed.row.destroy();
    // * the browser tells that a track plays a moment after it is asked to
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function(this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', {value: false, configurable: true});
      setTimeout(() => this.dispatchEvent(new Event('play')), 0);
      return Promise.resolve();
    });
    controller.next();
    const next = controller.getMedia(PEER_ID, MID);

    // * the edit comes before the browser tells that the track the list went on to plays
    mirror.set(`${PEER_ID}_history_${MID}`, musicMessage(EDITED));
    const edited = renderRow(EDITED, false);

    // * the list plays the track it went on to, its file loaded
    await vi.waitFor(() => expect(controller.getPlayingMedia()).toBe(next));
    await vi.waitFor(() => expect(next.src).toBe('blob:' + SENT));
    expect(edited.media.src).toBe('');

    // * and nothing holds it once it stops: it goes, the new file's track keeps its place
    controller.stop(undefined, true);
    expect(next.isConnected).toBe(false);
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);
  });

  it('does not bring the old file back from a copy of the message older than the edit', async() => {
    renderRow(SENT).row.destroy();
    const edited = renderRow(EDITED);

    // * a search under way when the edit came hands its copy of the message from before
    const stale = controller.addMedia({message: musicMessage(SENT), autoload: false});

    expect(stale).toBe(edited.media);
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);
    await vi.waitFor(() => expect(edited.media.src).toBe('blob:' + EDITED));
  });

  it('does not bring the old file back from a copy of the same date as an edit that kept it', async() => {
    // * the media edited here: the message has the new file before the server answers, its edit date as it was
    const sent = documentMessage(MID, {id: SENT, type: 'audio', mime_type: 'audio/mpeg'}, 50);
    const edited = documentMessage(MID, {id: EDITED, type: 'audio', mime_type: 'audio/mpeg'}, 50);
    const old = renderMessageRow(sent);
    mirror.set(`${PEER_ID}_history_${MID}`, edited);
    const row = renderMessageRow(edited);
    expect(row.media).not.toBe(old.media);
    old.row.destroy();

    // * a search under way hands its copy from before the edit, of the same date
    const stale = controller.addMedia({message: sent, autoload: false});

    expect(stale).toBe(row.media);
    expect(controller.getMedia(PEER_ID, MID)).toBe(row.media);
    await vi.waitFor(() => expect(row.media.src).toBe('blob:' + EDITED));
  });

  it('does not undo a later edit that brought the first file back, from a copy of the message in between', async() => {
    const versionOf = (docId: string, editDate?: number) => documentMessage(MID, {id: docId, type: 'audio', mime_type: 'audio/mpeg'}, editDate);
    // * the first file, its row still shown; the message went to another file and back since
    const listed = renderMessageRow(versionOf('first'), false);
    renderMessageRow(versionOf('first', 300), false);

    // * a search under way hands its copy from in between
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
    // * the new file's track keeps its place, and loads when it is asked to
    expect(controller.getMedia(PEER_ID, MID)).toBe(edited.media);
    controller.resolveWaitingForLoadMedia(PEER_ID, MID);
    await vi.waitFor(() => expect(edited.media.src).toBe('blob:' + EDITED));
  });
});

// * A chat's welcome messages are a store of their own: their ids are not the history's, whose message of the same id is
// * another one (as a scheduled message's).
describe('welcome messages', () => {
  const welcomeMessage = (mid: number, docId: string, editDate?: number) => {
    const message = documentMessage(mid, {id: docId, type: 'voice', mime_type: 'audio/ogg'}, editDate);
    message.pFlags.welcome_template = true;
    mirror.set(`${PEER_ID}_welcome_${mid}`, message);
    return message;
  };

  it('go on to the next welcome message after the chat that showed them is closed', () => {
    // * the history holds a voice message of the same id as the second one (`beforeEach`)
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
    // * edited here: the new file before the server answers, the edit date as it was
    const edited = renderMessageRow(welcomeMessage(10, 'edited', 50));

    expect(edited.media).not.toBe(old.media);
    expect(controller.getMedia(PEER_ID, 10)).toBe(edited.media);
  });
});

// * Tracks no chat holds - the profile playlist's, the music picker's - are messages built locally, and the player
// * keeps one track per peer and message id for the whole tab. They are all of one peer when they are the user's own
// * (their profile's music, the picker): two lists numbering their messages each from -1 gave one song's row the
// * track of another - a profile playlist opened again in another order while a song played, or the picker opened
// * beside it. A song of a profile has one id for the tab's whole life; no two songs, and nothing of the picker, share one.
describe('ids of locally built audio messages', () => {
  it('are one per song of a profile, whichever playlist of it asks and in whatever order', async() => {
    const first = await createPlaylist();
    // * the same profile's playlist opened again, its songs in another order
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

    // * opened again: the playing song's row is handed its track (`globalMedia`), the other is built anew
    const again = await createPlaylist();
    const secondTab = getMiddleware();
    rows.push(secondTab);
    expect(again.getFakeMid(song1.id)).toBe(controller.getPlayingDetails().message.mid);
    controller.holdMedia(playing, secondTab.get());
    const song2Row = await renderSongRow(again, song2, secondTab);

    // * the list it played from goes on, to the very track the row opened again shows
    expect(() => controller.next()).not.toThrow();
    expect(controller.getPlayingMedia()).toBe(song2Row);

    // * the first song, pressed in the tab opened again: its row's track is still there, and the list knows it
    openPlaylist(again, song1.id);
    expect(playing.isConnected).toBe(true);
    playing.play();
    expect(controller.getPlayingMedia()).toBe(playing);
    await vi.waitFor(() => expect(again.getNext().length).toBe(1));
    expect(() => controller.next()).not.toThrow();
    expect(controller.getPlayingDetails()?.doc.id).toBe(song2.id);
  }, 60_000);
});

// * A browser may refuse a play() - a pause right after it on a track still loading (a quick double press on the
// * player), an autoplay policy. The player's own calls take that as an answer, as the rows' do (`safePlay`): no
// * rejection is left unhandled.
describe('a play the browser refuses', () => {
  it('is no unhandled rejection, from the plate\'s button or a list going on to its next track', async() => {
    const {media} = renderMessageRow(voiceMessage(MIDS[0]), false);
    // * on the track itself, past the spy: a spy watches the promise it returns, which counts as handling it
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
