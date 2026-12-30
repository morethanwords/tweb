import {afterEach, describe, expect, it, vi} from 'vitest';
import {AppStickersManager} from '@appManagers/appStickersManager';
import {ApiUpdatesManager} from '@appManagers/apiUpdatesManager';
import {AppEmojiManager} from '@appManagers/appEmojiManager';
import {AppReactionsManager} from '@appManagers/appReactionsManager';
import {getStickerSetInputByStickerSet} from '@lib/appManagers/utils/stickers/getStickerSetInput';
import {ids} from '@/tests/helpers/listChangeRefusals';
import makeStickerSet from '@/tests/mocks/stickerSet';

const set = (id: string) => makeStickerSet(id);
const covered = (id: string) => ({_: 'stickerSetNoCovered', set: set(id)} as any);

function createStickersManager() {
  const invokeApi = vi.fn().mockResolvedValue(true);
  const invokeApiSingleProcess = vi.fn((options: {method: string, params: any, processResult: (result: any) => any}) => {
    return Promise.resolve(options.processResult(answers[options.method](options.params)));
  });
  const invokeApiHashable = vi.fn((options: {method: string, processResult: (result: any) => any}) => {
    return Promise.resolve(options.processResult(answers[options.method]({})));
  });
  const answers: {[method: string]: (params: any) => any} = {};
  const manager = new AppStickersManager();
  const storage = {
    getFromCache: (): any => undefined,
    setToCache: (_key: string, value: any) => value,
    set: vi.fn()
  };
  Object.assign(manager as any, {
    apiManager: {invokeApi, invokeApiSingleProcess, invokeApiHashable},
    appDocsManager: {saveDoc: (doc: any) => doc},
    appStoragesManager: {getStickerSetsStore: () => storage},
    storage
  });
  manager.clear(true);
  return {manager, invokeApi, invokeApiSingleProcess, answers};
}

function keepStickerSets(manager: AppStickersManager) {
  const cache: {[key: string]: any} = {};
  const dispatchEvent = vi.fn();
  Object.assign(manager as any, {
    storage: {
      getFromCache: (key: string) => cache[key],
      set: vi.fn(),
      delete: vi.fn()
    },
    rootScope: {dispatchEvent}
  });

  const keep = (stickerSet: any, documents: any[] = []) => {
    const kept = {set: stickerSet, documents, packs: [] as any[], keywords: [] as any[]};
    cache[(manager as any).getCacheKey(getStickerSetInputByStickerSet(stickerSet))] = kept;
    return kept;
  };

  return {keep, dispatchEvent};
}

it('drops only packs removed on another device from an already loaded sticker panel', async() => {
  const {manager, answers, invokeApi} = createStickersManager();
  const updates = new ApiUpdatesManager();
  Object.assign(updates, {log: vi.fn()});
  Object.assign(manager, {apiUpdatesManager: updates, rootScope: {addEventListener: vi.fn()}});
  (manager as any).after();
  const {keep, dispatchEvent} = keepStickerSets(manager);
  const removed = keep(makeStickerSet('1', {installed_date: 100}));
  const kept = keep(makeStickerSet('2', {installed_date: 100}));
  let sets = [removed.set, kept.set];
  const read = answers['messages.getAllStickers'] = vi.fn(() => ({_: 'messages.allStickers', sets}));
  await manager.getAllStickers();

  updates.saveUpdate({_: 'updateStickerSets', pFlags: {emojis: true}});
  updates.saveUpdate({_: 'updateStickerSets', pFlags: {masks: true}});
  expect(read).toHaveBeenCalledOnce();
  sets = [kept.set];
  updates.saveUpdate({_: 'updateStickerSets', pFlags: {}});
  await vi.waitFor(() => expect(dispatchEvent).toHaveBeenCalledExactlyOnceWith('stickers_deleted', removed.set));
  expect(removed.set.installed_date).toBeUndefined();
  expect(kept.set.installed_date).toBe(100);

  sets = [];
  updates.saveUpdate({_: 'updateStickerSets', pFlags: {}});
  await vi.waitFor(() => expect(dispatchEvent).toHaveBeenLastCalledWith('stickers_deleted', kept.set));
  expect(kept.set.installed_date).toBeUndefined();
  expect(invokeApi).not.toHaveBeenCalled();

  const added = keep(makeStickerSet('3'));
  await manager.toggleStickerSet(added.set);
  expect(added.set.installed_date).toBeDefined();
  updates.saveUpdate({_: 'updateStickerSets', pFlags: {}});
  await vi.waitFor(() => expect(dispatchEvent).toHaveBeenLastCalledWith('stickers_deleted', added.set));
  expect(added.set.installed_date).toBeUndefined();
});

describe('trending sets: older pages and read marks', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('pages the old trending sets by the count loaded, and ends on a short page', async() => {
    const {manager, invokeApiSingleProcess, answers} = createStickersManager();
    answers['messages.getOldFeaturedStickers'] = ({offset}) => ({
      _: 'messages.featuredStickers',
      pFlags: {},
      hash: 0,
      count: 0,
      unread: [],
      sets: Array.from({length: offset ? 3 : 40}, (_, idx) => covered('' + (offset + idx)))
    });

    const first = await manager.getOldFeaturedStickers(0);
    expect(invokeApiSingleProcess.mock.calls[0][0].params).toEqual({offset: 0, limit: 40, hash: 0});
    expect(first.sets).toHaveLength(40);
    expect(first.nextOffset).toBe(40);

    const last = await manager.getOldFeaturedStickers(40);
    expect(last.sets).toHaveLength(3);
    expect(last.nextOffset).toBeUndefined();
  });

  it('marks read only the unread sets seen, together, a second after the first', async() => {
    vi.useFakeTimers();
    const {manager, invokeApi, answers} = createStickersManager();
    answers['messages.getFeaturedStickers'] = () => ({
      _: 'messages.featuredStickers',
      pFlags: {},
      hash: 1,
      count: 3,
      unread: ['1', '2'],
      sets: [covered('1'), covered('2'), covered('3')]
    });
    answers['messages.getOldFeaturedStickers'] = () => ({
      _: 'messages.featuredStickers',
      pFlags: {},
      hash: 0,
      count: 0,
      unread: ['10'],
      sets: [covered('10')]
    });

    await manager.getFeaturedStickers();
    await manager.getOldFeaturedStickers(0);

    manager.readFeaturedStickerSets(['1', '3']);
    await vi.advanceTimersByTimeAsync(500);
    manager.readFeaturedStickerSets(['10', '1']);
    expect(invokeApi).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(500);
    expect(invokeApi).toHaveBeenCalledOnce();
    expect(invokeApi).toHaveBeenCalledWith('messages.readFeaturedStickers', {id: ['1', '10']});

    manager.readFeaturedStickerSets(['1', '10', '3']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(invokeApi).toHaveBeenCalledOnce();

    manager.readFeaturedStickerSets(['2']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(invokeApi).toHaveBeenLastCalledWith('messages.readFeaturedStickers', {id: ['2']});
  });

  it('asks for the read marks again when sets were read elsewhere, keeping what is unread still', async() => {
    vi.useFakeTimers();
    const {manager, invokeApi, answers} = createStickersManager();
    let listeners!: {updateReadFeaturedStickers: () => void};
    Object.assign(manager as any, {
      apiUpdatesManager: {addMultipleEventsListeners: (l: typeof listeners) => listeners = l},
      rootScope: {addEventListener: vi.fn()}
    });
    const storage = (manager as any).storage;
    (manager as any).after();
    Object.assign(manager as any, {storage});

    let unread = ['1', '2', '3'];
    answers['messages.getFeaturedStickers'] = () => ({
      _: 'messages.featuredStickers',
      pFlags: {},
      hash: 1,
      count: 3,
      unread,
      sets: [covered('1'), covered('2'), covered('3')]
    });
    answers['messages.getOldFeaturedStickers'] = () => ({
      _: 'messages.featuredStickers',
      pFlags: {},
      hash: 0,
      count: 0,
      unread: ['10'],
      sets: [covered('10')]
    });

    await manager.getFeaturedStickers();
    await manager.getOldFeaturedStickers(0);
    manager.readFeaturedStickerSets(['3']);

    unread = ['2', '3'];
    listeners.updateReadFeaturedStickers();
    await vi.advanceTimersByTimeAsync(0);

    manager.readFeaturedStickerSets(['1', '2', '10']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(invokeApi).toHaveBeenCalledOnce();
    expect(invokeApi).toHaveBeenCalledWith('messages.readFeaturedStickers', {id: ['3', '2', '10']});
  });

  it('asks nothing when sets were read elsewhere and none is unread here', () => {
    const {manager} = createStickersManager();
    let listeners!: {updateReadFeaturedStickers: () => void};
    Object.assign(manager as any, {
      apiUpdatesManager: {addMultipleEventsListeners: (l: typeof listeners) => listeners = l},
      rootScope: {addEventListener: vi.fn()}
    });
    (manager as any).after();
    const getFeaturedStickers = vi.spyOn(manager, 'getFeaturedStickers');

    listeners.updateReadFeaturedStickers();

    expect(getFeaturedStickers).not.toHaveBeenCalled();
  });
});

describe('archived sets', () => {
  it('asks a page after the last set and answers the sets themselves with the total', async() => {
    const {manager, invokeApiSingleProcess, answers} = createStickersManager();
    answers['messages.getArchivedStickers'] = () => ({
      _: 'messages.archivedStickers',
      count: 20,
      sets: [covered('5'), covered('6')]
    });

    const page = await manager.getArchivedStickers('4');

    expect(invokeApiSingleProcess.mock.calls[0][0].method).toBe('messages.getArchivedStickers');
    expect(invokeApiSingleProcess.mock.calls[0][0].params).toEqual({offset_id: '4', limit: 15});
    expect(page.count).toBe(20);
    expect(page.sets.map((set) => set.id)).toEqual(['5', '6']);

    await manager.getArchivedStickers(0, 0);
    expect(invokeApiSingleProcess.mock.calls[1][0].params).toEqual({offset_id: 0, limit: 0});
  });

  it('takes the server\'s word that a set kept here as installed is archived, so Add restores it', async() => {
    const {manager, invokeApi, answers} = createStickersManager();
    const {keep, dispatchEvent} = keepStickerSets(manager);

    const installed = {...set('5'), installed_date: 100};
    const documents = [{_: 'document', id: 'd1'}];
    const cached = keep(installed, documents);
    answers['messages.getArchivedStickers'] = () => ({
      _: 'messages.archivedStickers',
      count: 1,
      sets: [{_: 'stickerSetNoCovered', set: {...set('5'), installed_date: 100, pFlags: {archived: true}}}]
    });

    const page = await manager.getArchivedStickers();

    expect(installed.pFlags.archived).toBe(true);
    expect(cached.documents).toBe(documents);
    expect(cached.documents).toHaveLength(1);
    expect(dispatchEvent).toHaveBeenCalledWith('stickers_deleted', installed);

    await manager.toggleStickerSet(page.sets[0]);
    expect(invokeApi).toHaveBeenCalledWith('messages.installStickerSet', {
      stickerset: getStickerSetInputByStickerSet(installed),
      archived: false
    });
    expect(invokeApi.mock.calls.map((call) => call[0])).not.toContain('messages.uninstallStickerSet');
  });
});

describe('the popup of several packs: one button for all of them', () => {
  const pack = (id: string, added?: boolean) => ({...set(id), pFlags: {emojis: true}, ...(added ? {installed_date: 100} : {})});
  const sent = (invokeApi: ReturnType<typeof vi.fn>) => invokeApi.mock.calls.map(([method, params]) => [method, params.stickerset.id]);

  it('Add adds the packs not added yet and keeps the one added already', async() => {
    const {manager, invokeApi} = createStickersManager();
    const {keep} = keepStickerSets(manager);
    const packs = [pack('1'), pack('2', true), pack('3')];
    packs.forEach((pack) => keep(pack));

    await manager.setStickerSetsAdded(packs, true);

    expect(sent(invokeApi)).toEqual([
      ['messages.installStickerSet', '1'],
      ['messages.installStickerSet', '3']
    ]);
    expect(packs.map((pack) => !!pack.installed_date)).toEqual([true, true, true]);
  });

  it('Remove takes out the packs that are added, and only those', async() => {
    const {manager, invokeApi} = createStickersManager();
    const {keep} = keepStickerSets(manager);
    const packs = [pack('1', true), pack('2'), pack('3', true)];
    packs.forEach((pack) => keep(pack));

    await manager.setStickerSetsAdded(packs, false);

    expect(sent(invokeApi)).toEqual([
      ['messages.uninstallStickerSet', '1'],
      ['messages.uninstallStickerSet', '3']
    ]);
  });

  it('goes by the packs as they are now, not as the popup got them', async() => {
    const {manager, invokeApi} = createStickersManager();
    const {keep} = keepStickerSets(manager);
    keep(pack('1', true));
    keep(pack('2'));

    await manager.setStickerSetsAdded([pack('1'), pack('2')], true);

    expect(sent(invokeApi)).toEqual([['messages.installStickerSet', '2']]);
  });

  it('an archived pack counts as not added: Add brings it back', async() => {
    const {manager, invokeApi} = createStickersManager();
    const {keep} = keepStickerSets(manager);
    const archived = {...pack('1', true), pFlags: {emojis: true, archived: true}};
    keep(archived);

    await manager.setStickerSetsAdded([archived], true);

    expect(sent(invokeApi)).toEqual([['messages.installStickerSet', '1']]);
    expect(archived.pFlags.archived).toBeUndefined();
  });
});

describe('AppEmojiManager.getEmojiGroups', () => {
  it.each([
    ['stickers', 'messages.getEmojiStickerGroups'],
    ['esg', 'messages.getEmojiGroups'],
    ['status', 'messages.getEmojiStatusGroups'],
    ['profilePhoto', 'messages.getEmojiProfilePhotoGroups']
  ] as const)('asks the %s groups with %s', async(type, method) => {
    const invokeApiSingleProcess = vi.fn((options: {processResult: (result: any) => any}) => {
      return Promise.resolve(options.processResult({_: 'messages.emojiGroups', hash: 0, groups: []}));
    });
    const manager = new AppEmojiManager();
    Object.assign(manager as any, {
      apiManager: {invokeApiSingleProcess},
      getCustomEmojiDocument: vi.fn()
    });

    await manager.getEmojiGroups(type);

    expect(invokeApiSingleProcess).toHaveBeenCalledOnce();
    expect(invokeApiSingleProcess.mock.calls[0][0]).toMatchObject({method, params: {hash: 0}});
  });
});

describe('AppReactionsManager.clearRecentReactions', () => {
  it('forgets the recent reactions at once and tells the server', async() => {
    const invokeApi = vi.fn().mockResolvedValue(true);
    const invokeApiHashable = vi.fn();
    const manager = new AppReactionsManager();
    Object.assign(manager as any, {
      apiManager: {invokeApi, invokeApiHashable}
    });
    manager.clear(true);
    (manager as any).reactions.recent = [{_: 'reactionEmoji', emoticon: '🔥'}];

    await manager.clearRecentReactions();

    expect(invokeApi).toHaveBeenCalledWith('messages.clearRecentReactions');
    expect(manager.getRecentReactions()).toEqual([]);
    expect(invokeApiHashable).not.toHaveBeenCalled();
  });
});

describe('stickers by emoji from the user\'s own sets', () => {
  function createSearch() {
    const {manager, answers} = createStickersManager();
    const stickerSets: {[id: string]: any} = {};
    const docs: {[id: string]: any} = {};
    const addSet = (id: string) => {
      const doc = {_: 'document', id: 'doc' + id, attributes: [] as any[]};
      docs[doc.id] = doc;
      stickerSets[id] = {set: {...set(id), installed_date: 100}, packs: [{emoticon: '🐱', documents: [doc.id]}], documents: [doc]};
    };

    Object.assign(manager as any, {
      appDocsManager: {saveDoc: (doc: any) => doc, getDoc: (id: string) => docs[id]},
      rootScope: {dispatchEvent: vi.fn()},
      getStickerSet: ({id}: {id: string}) => stickerSets[id]
    });
    answers['messages.getAllStickers'] = () => ({
      _: 'messages.allStickers',
      hash: 0,
      sets: Object.values(stickerSets).map((stickerSet) => stickerSet.set)
    });
    answers['messages.getRecentStickers'] = () => ({_: 'messages.recentStickers', hash: 0, packs: [], stickers: [], dates: []});

    const search = () => manager.getStickersByEmoticon({emoticon: '🐱', includeOurStickers: true}).then(ids);
    return {manager, stickerSets, addSet, search};
  }

  it.each([
    ['👍', '👍🏽'],
    ['✌', '✌️'],
    ['✌️', '✌🏿']
  ])('suggests the stickers of %s for %s', async(packEmoticon, emoticon) => {
    const {manager, stickerSets, addSet} = createSearch();
    addSet('1');
    addSet('2');
    stickerSets['1'].packs[0].emoticon = packEmoticon;
    expect(ids(await manager.getStickersByEmoticon({emoticon, includeOurStickers: true}))).toEqual(['doc1']);
  });

  it('suggests the stickers of a set added since', async() => {
    const {manager, addSet, search} = createSearch();
    addSet('1');
    expect(await search()).toEqual(['doc1']);

    addSet('2');
    await manager.toggleStickerSet(set('2'));

    expect(await search()).toEqual(['doc1', 'doc2']);
  });

  it('no longer suggests the stickers of a set taken out or archived since', async() => {
    const {manager, stickerSets, addSet, search} = createSearch();
    addSet('1');
    addSet('2');
    addSet('3');
    expect(await search()).toEqual(['doc1', 'doc2', 'doc3']);

    const removed = stickerSets['2'].set;
    delete stickerSets['2'];
    await manager.toggleStickerSet(removed);
    expect(await search()).toEqual(['doc1', 'doc3']);

    const archived = stickerSets['3'].set;
    delete stickerSets['3'];
    await manager.archiveStickerSet(archived);
    expect(await search()).toEqual(['doc1']);
  });

  it('keeps the search for an emoji while the sets stay as they are', async() => {
    const {manager, addSet, search} = createSearch();
    addSet('1');
    const first = manager.getStickersByEmoticon({emoticon: '🐱', includeOurStickers: true});
    expect(manager.getStickersByEmoticon({emoticon: '🐱', includeOurStickers: true})).toBe(first);
    expect(await search()).toEqual(['doc1']);
  });
});
