// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import type {User} from '@layer';

const mocks = vi.hoisted(() => ({
  search: undefined as unknown as (value: string) => void,
  shown: [] as PeerId[]
}));

vi.mock('@components/webApp', () => ({default: class {}}));
vi.mock('@components/avatarNew', () => import('@/tests/mocks/avatarNew'));
vi.mock('@components/inputSearch', () => ({
  default: class {
    public container = document.createElement('div');
    constructor(options: {onChange: (value: string) => void}) {
      mocks.search = options.onChange;
    }
  }
}));
vi.mock('@components/chat/similarChannels', () => ({
  SimilarPeer: (props: {peerId: PeerId}) => {
    mocks.shown.push(props.peerId);
    return document.createElement('div');
  }
}));
// * a tab's title is measured on a canvas, which jsdom has not
vi.mock('@helpers/canvas/getTextWidth', () => ({default: () => 100}));
// * the import graph's worker bootstrap: nothing here talks to a worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

const APP_ID = (21 as UserId).toPeerId(false);
const PLAIN_BOT_ID = (22 as UserId).toPeerId(false);

const makeBot = (id: PeerId, pFlags: User.user['pFlags']) => ({_: 'user', id: id.toUserId(), first_name: 'Quiz', pFlags: {bot: true, ...pFlags}}) as User.user;

async function openCatalogue(getPopularAppBots: () => Promise<{nextOffset?: string, userIds: UserId[]}>) {
  stubBrowserGlobals();
  const {default: rootScope} = await import('@lib/rootScope');
  const {reconcilePeer} = await import('@stores/peers');
  const {openCatalogueInAppBrowser} = await import('@components/browser');
  const found = deferredPromise<void>();
  const searchContacts = vi.fn(async() => {
    await found;
    // * the found users are mirrored into the tab before the answer comes
    reconcilePeer(APP_ID, makeBot(APP_ID, {bot_has_main_app: true}));
    reconcilePeer(PLAIN_BOT_ID, makeBot(PLAIN_BOT_ID, {}));
    return {my_results: [] as PeerId[], results: [APP_ID, PLAIN_BOT_ID]};
  });
  rootScope.managers = {
    appUsersManager: {searchContacts, getTopPeers: async(): Promise<any[]> => []},
    appAttachMenuBotsManager: {getPopularAppBots}
  } as any;

  mocks.shown.length = 0;
  await openCatalogueInAppBrowser();
  mocks.search('quiz');
  return {reconcilePeer, found};
}

test('the search of the mini apps finds one the app has not loaded, and no bot without an app', async() => {
  const {found} = await openCatalogue(async() => ({userIds: []}));
  found.resolve();

  await vi.waitFor(() => expect(mocks.shown).toContain(APP_ID));
  expect(mocks.shown).not.toContain(PLAIN_BOT_ID);
}, 60_000);

test('one that came with the popular ones after the search began is among the found too', async() => {
  const popular = deferredPromise<{userIds: UserId[]}>();
  const {reconcilePeer, found} = await openCatalogue(() => popular);
  await pause(0);
  reconcilePeer(APP_ID, makeBot(APP_ID, {bot_has_main_app: true}));
  popular.resolve({userIds: [APP_ID.toUserId()]});
  await vi.waitFor(() => expect(mocks.shown).toEqual([APP_ID]));

  found.resolve();
  await vi.waitFor(() => expect(mocks.shown).toEqual([APP_ID, APP_ID]));
}, 60_000);
