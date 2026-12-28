// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import deferredPromise from '@helpers/cancellablePromise';
import rootScope from '@lib/rootScope';
import {hotReloadGuard, registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {makeQuietSidebarSlider} from '@/tests/helpers/sidebarSlider';

const mocks = vi.hoisted(() => {
  class FakeList {
    public sortedList: unknown;
    public requestItemForIdx = () => {};
    public onListShrinked = () => {};
    public bindScrollable() {}
    public attachPinnedReorder() {}
    public destroy() {}
  }

  class FakeSortedList {
    public list = document.createElement('div');
    public addPinned() {}
  }

  return {
    getChat: vi.fn(),
    getUser: vi.fn(),
    FakeList,
    FakeSortedList,
    FakeSelection: class {
      public cleanup() {}
    }
  };
});

import '@/tests/mocks/sidebars';
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: mocks.getChat, getUser: mocks.getUser}}));
vi.mock('@components/autonomousDialogList/forumTopics', () => ({AutonomousForumTopicList: mocks.FakeList}));
vi.mock('@components/autonomousDialogList/botforumTopics', () => ({AutonomousBotforumTopicList: mocks.FakeList}));
vi.mock('@components/autonomousDialogList/monoforumThreads', () => ({AutonomousMonoforumThreadList: mocks.FakeList}));
vi.mock('@components/sortedDialogList', () => ({default: mocks.FakeSortedList}));
vi.mock('@components/forumTopicsSelection', () => ({default: mocks.FakeSelection}));
vi.mock('@components/buttonMenuToggle', () => ({default: () => document.createElement('div')}));

type ForumTabClass = typeof import('@components/forumTab/forumTab').ForumTab;

async function setup(getTabClass: () => Promise<ForumTabClass> = async() => (await import('@components/forumTab/forumTab')).ForumTab) {
  stubBrowserGlobals();
  registerHotReloadGuard({appDialogsManager: {setListClickListener: noop, toggleForumTab: vi.fn()} as any});
  const TabClass = await getTabClass();

  const below = {};
  const onCloseTab = vi.fn();
  const slider = makeQuietSidebarSlider({historyTabIds: [below], addTab: noop, onCloseTab});
  const tab = new TabClass(slider);
  const requestClose = () => (tab as any)._close();
  const expectClosedOnce = () => {
    expect(onCloseTab.mock.calls.map(([closed]) => closed)).toEqual([tab]);
    expect(slider.getHistory()).toEqual([below]);
  };

  return {tab, slider, onCloseTab, requestClose, expectClosedOnce};
}

describe('forum tab in the left column: closing itself', () => {
  test('closes while it is in the column, and not again once it is not', async() => {
    const {tab, slider, requestClose, expectClosedOnce} = await setup();
    await slider.selectTab(tab);

    requestClose();
    requestClose();
    expectClosedOnce();
  });

  test('a reason to close that comes while it is opening closes it once it is open', async() => {
    const {tab, onCloseTab, requestClose, expectClosedOnce} = await setup();
    const firstPage = deferredPromise<void>();
    tab.init = () => firstPage;

    const opened = tab.open({peerId: 1 as PeerId, managers: undefined as any});
    requestClose();
    expect(onCloseTab).not.toHaveBeenCalled();

    firstPage.resolve();
    await opened;
    expectClosedOnce();
  });

  test.each([
    ['still the column\'s topic list', true],
    ['closed meanwhile', false]
  ])('a list whose first page comes when it is %s slides in: %s', async(_, shown) => {
    const {tab} = await setup();
    const firstPage = deferredPromise<void>();
    tab.triggerAsyncInit = () => firstPage;
    hotReloadGuard.appDialogsManager.forumTab = tab;

    const toggled = tab.toggle(true);
    if(!shown) hotReloadGuard.appDialogsManager.forumTab = undefined;
    firstPage.resolve();
    await toggled;
    expect(tab.container.classList.contains('is-visible')).toBe(shown);
  });

  const GROUP = 5 as ChatId, BOT = 7 as UserId;
  test.each([
    ['a group whose topics are turned off', async() => (await import('@components/forumTab/groupForumTab')).GroupForumTab, () => {
      mocks.getChat.mockReturnValue({_: 'channel', pFlags: {}});
      rootScope.dispatchEventSingle('chat_update', GROUP);
    }, GROUP.toPeerId(true)],
    ['a bot whose forum view is turned off', async() => (await import('@components/forumTab/botforumTab')).BotforumTab, () => {
      mocks.getUser.mockReturnValue({_: 'user', pFlags: {}});
      rootScope.dispatchEventSingle('user_update', BOT);
    }, BOT.toPeerId(false)]
  ])('%s: the update closes it, once', async(_, getTabClass, turnOff, peerId) => {
    const {tab, slider, expectClosedOnce} = await setup(getTabClass as () => Promise<ForumTabClass>);
    Object.assign(tab, {peerId});
    (tab as any).syncInit();
    await slider.selectTab(tab);

    turnOff();
    turnOff();
    expectClosedOnce();
    tab.listenerSetter.removeAll();
  });
}, 60e3);
