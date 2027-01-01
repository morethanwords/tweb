// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import rootScope from '@lib/rootScope';
import pause from '@helpers/schedulers/pause';
import pressKey from '@/tests/helpers/pressKey';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';
import {makeSharedMediaMessages, video} from '@/tests/helpers/richMessages';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/chat/contextMenu', () => ({}));
vi.mock('@components/chat/selection', () => ({SearchSelection: class {cleanup() {}}}));
vi.mock('@components/mediaPeek', () => ({default: vi.fn()}));
vi.mock('@components/peerProfile', () => ({}));
vi.mock('@components/stories/profileList', () => ({profileStoriesButtonMenu: () => []}));
vi.mock('@components/stargifts/profileList', () => ({profileStarGiftsButtonMenu: () => []}));
vi.mock('@components/addChatUsers', () => ({}));

let AppSharedMediaTab: typeof import('@components/sidebarRight/tabs/sharedMediaTab')['default'];
let makeQuietSidebarSlider: typeof import('@/tests/helpers/sidebarSlider')['makeQuietSidebarSlider'];

beforeAll(async() => {
  stubComponentGlobals();
  ({default: AppSharedMediaTab} = await import('@components/sidebarRight/tabs/sharedMediaTab'));
  await import('@components/sidebarRight/tabs/sharedMedia');
  ({makeQuietSidebarSlider} = await import('@/tests/helpers/sidebarSlider'));
  const {registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
  registerHotReloadGuard({});
  applyLocalLangPack();
}, 120_000);

const USER = 1 as PeerId;
const FORUM = -300 as PeerId;

test('shared media keeps the last checked type without starting another search', async() => {
  const {simulateClickEvent} = await import('@helpers/dom/clickEvent');
  const {default: contextMenuController} = await import('@helpers/contextMenuController');
  const tab = makeQuietSidebarSlider({managers: {}}).createTab(AppSharedMediaTab);
  onTestFinished(() => {
    contextMenuController.close();
    tab.destroy();
  });
  tab.setPeer(USER);
  await tab['_render']();
  const search = tab.searchSuper;
  const setFilter = vi.spyOn(search, 'setMediaInputFilter').mockResolvedValue(undefined);
  search.onChangeTab!(search.mediaTabsMap.get('media')!);
  simulateClickEvent(tab.header.querySelector<HTMLElement>('.btn-menu-toggle')!);
  const menu = await vi.waitUntil(() => document.querySelector('.btn-menu.active'));
  const [photos, videos] = menu.querySelectorAll<HTMLInputElement>('[role="menuitemcheckbox"]');

  const videoRow = videos.closest<HTMLElement>('.btn-menu-item')!;
  simulateClickEvent(videoRow);
  pressKey(photos, ' ');
  expect([photos.checked, videos.checked]).toEqual([true, false]);
  expect(setFilter).toHaveBeenCalledExactlyOnceWith('inputMessagesFilterPhotos');

  simulateClickEvent(videoRow);
  expect([photos.checked, videos.checked]).toEqual([true, true]);
  expect(setFilter).toHaveBeenLastCalledWith('inputMessagesFilterPhotoVideo');

  pressKey(photos, 'Enter');
  simulateClickEvent(videoRow);
  expect([photos.checked, videos.checked]).toEqual([false, true]);
  expect(setFilter).toHaveBeenCalledTimes(3);
  expect(setFilter).toHaveBeenLastCalledWith('inputMessagesFilterVideo');
});

test.each([
  {peerId: USER, threadId: undefined, total: 2, subtitle: '2 photos'},
  {peerId: FORUM, threadId: undefined, total: 2, subtitle: '1 photo, 1 video'},
  {peerId: FORUM, threadId: 10, total: 2, subtitle: '1 photo, 1 video'},
  {peerId: FORUM, threadId: 20, total: 1, subtitle: '1 photo'}
])('after a reply, shared media of peer $peerId, topic $threadId shows $subtitle', async({peerId, threadId, total, subtitle}) => {
  const isForum = peerId === FORUM;
  const slider = makeQuietSidebarSlider({managers: {appPeersManager: {isForum: async() => isForum}}});
  const tab = slider.createTab(AppSharedMediaTab);
  onTestFinished(() => tab.destroy());
  tab.setPeer(peerId, threadId);
  await tab['_render']();
  const search = tab.searchSuper;
  search.setCounter('media', 1);
  search['setMediaCounters']({photos: 1, videos: 0});

  const {plainPhoto: reply} = makeSharedMediaMessages();
  reply.peerId = peerId;
  reply.reply_to = {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 11};
  if(isForum) {
    reply.peer_id = {_: 'peerChannel', channel_id: peerId.toChatId()};
    reply.media = {_: 'messageMediaDocument', pFlags: {}, document: video};
    reply.reply_to.pFlags.forum_topic = true;
    reply.reply_to.reply_to_top_id = 10;
  }
  rootScope.dispatchEventSingle('history_multiappend', reply);
  await pause(0);

  expect(search.counters.media).toBe(total);
  const subtitles = tab.header.querySelectorAll('.sidebar-header__subtitle .transition-item');
  expect(Array.from(subtitles, (item) => item.textContent)).toContain(subtitle);
});
