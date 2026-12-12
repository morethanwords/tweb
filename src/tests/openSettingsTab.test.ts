import {describe, expect, test, vi} from 'vitest';
import openSettingsTab, {showSettingsTab} from '@components/openSettingsTab';
import {openSectionTab} from '@lib/settingsSearch/openers';
import {hotReloadGuard, registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {makeTabStackSlider} from '@/tests/helpers/tabStackSlider';
import {setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {getMiddleware} from '@helpers/middleware';
import mediaSizes from '@helpers/mediaSizes';
import {APP_TABS, LEFT_COLUMN_ACTIVE_CLASSNAME} from '@lib/appColumns';
import SliderSuperTab from '@components/sliderTab';
import appNavigationController from '@components/appNavigationController';

class FakeTab {
  public open = vi.fn(() => Promise.resolve());
}
class OtherTab {
  public open = vi.fn(() => Promise.resolve());
}

describe('openSettingsTab: a screen opened from several places is one screen', () => {
  test('not open: it is made and opened', () => {
    const slider = makeTabStackSlider([new OtherTab()]);
    const tab = openSettingsTab(slider as any, FakeTab as any) as unknown as FakeTab;
    expect(slider.createTab).toHaveBeenCalledTimes(1);
    expect(tab.open).toHaveBeenCalledTimes(1);
    expect(slider.closeTabsUntilTab).not.toHaveBeenCalled();
  });

  test('open, at the top or under others: the same copy comes back, no second one', () => {
    for(const history of [[new FakeTab()], [new FakeTab(), new OtherTab()]]) {
      const slider = makeTabStackSlider(history);
      const tab = openSettingsTab(slider as any, FakeTab as any);
      expect(tab).toBe(history[0]);
      expect(slider.closeTabsUntilTab).toHaveBeenCalledWith(history[0]);
      expect(slider.createTab).not.toHaveBeenCalled();
      expect(history[0].open).not.toHaveBeenCalled();
    }
  });

  test('opened again while the first copy still sets itself up (not in the stack yet): that copy, no second one', async() => {
    let initDone: () => void;
    class SlowTab {
      public open = vi.fn();
    }
    const history: object[] = [];
    const slider = {
      ...makeTabStackSlider(history),
      createTab: vi.fn((ctor: any) => {
        const tab = new ctor();
        tab.open.mockImplementation(() => new Promise<void>((resolve) => initDone = () => {
          history.push(tab);
          resolve();
        }));
        return tab;
      })
    };
    const first = openSettingsTab(slider as any, SlowTab as any);
    const second = showSettingsTab(slider as any, SlowTab as any);
    expect(slider.createTab).toHaveBeenCalledTimes(1);
    initDone();
    expect(await second).toBe(first);
    expect((first as unknown as SlowTab).open).toHaveBeenCalledTimes(1);

    expect(openSettingsTab(slider as any, SlowTab as any)).toBe(first);
    expect(slider.createTab).toHaveBeenCalledTimes(1);
    expect(slider.closeTabsUntilTab).toHaveBeenCalledWith(first);
  });

  test('a copy still opening for the account switched away from is not the new account\'s: a new one opens', async() => {
    class SlowTab {
      public open = vi.fn(() => new Promise<void>(() => {}));
    }
    const slider = {...makeTabStackSlider([]), createTab: vi.fn((ctor: any) => new ctor())};
    const first = openSettingsTab(slider as any, SlowTab as any);
    setCurrentAccount(2);
    try {
      const second = openSettingsTab(slider as any, SlowTab as any);
      expect(second).not.toBe(first);
      expect(slider.createTab).toHaveBeenCalledTimes(2);
      expect(openSettingsTab(slider as any, SlowTab as any)).toBe(second);
      expect(slider.createTab).toHaveBeenCalledTimes(2);
    } finally {
      setCurrentAccount(1);
    }
  });

  test('awaited: a tab over the open copy that refuses to close leaves nothing shown', async() => {
    const slider = makeTabStackSlider([new FakeTab(), new OtherTab()]);
    slider.closeTabsUntilTab.mockResolvedValueOnce(false);
    expect(await showSettingsTab(slider as any, FakeTab as any)).toBeUndefined();
    expect(slider.createTab).not.toHaveBeenCalled();
  });

  test('the settings search: a section open over the screen the search lives in comes back, no second copy', async() => {
    registerHotReloadGuard({tabs: {FakeTab}} as any);
    const settings = new OtherTab();
    const slider = makeTabStackSlider([settings, new FakeTab()]);
    expect(await openSectionTab('FakeTab', slider as any, settings as any)).toBe(slider.history[1]);
    expect(slider.closeTabsUntilTab).toHaveBeenCalledWith(slider.history[1]);
    expect(slider.createTab).not.toHaveBeenCalled();

    const fresh = makeTabStackSlider([settings]);
    const tab = await openSectionTab('FakeTab', fresh as any, settings as any) as unknown as FakeTab;
    expect(fresh.createTab).toHaveBeenCalledTimes(1);
    expect(tab.open).toHaveBeenCalledTimes(1);
  });

  test('the settings search: a section open UNDER the screen the search lives in opens anew, that screen stays', async() => {
    registerHotReloadGuard({tabs: {FakeTab}} as any);
    const settings = new OtherTab();
    const under = new FakeTab();
    const slider = makeTabStackSlider([under, settings]);
    const tab = await openSectionTab('FakeTab', slider as any, settings as any);
    expect(tab).not.toBe(under);
    expect(slider.removeTabFromHistory).toHaveBeenCalledWith(under);
    expect(slider.history.filter((t) => t instanceof FakeTab)).toEqual([tab]);
    expect(slider.closeTabsUntilTab).not.toHaveBeenCalled();
    expect(slider.createTab).toHaveBeenCalledTimes(1);
  });

  test('the settings search: the result pressed again while the new copy sets itself up waits for that copy, no second one', async() => {
    const setUps: (() => void)[] = [];
    class SlowFakeTab {
      public open = vi.fn(() => new Promise<void>((resolve) => setUps.push(resolve)));
    }
    registerHotReloadGuard({tabs: {SlowFakeTab}} as any);
    const settings = new OtherTab();
    const under = new SlowFakeTab();
    const slider = makeTabStackSlider([under, settings]);
    const first = openSectionTab('SlowFakeTab', slider as any, settings as any);
    const second = openSectionTab('SlowFakeTab', slider as any, settings as any);
    await new Promise<void>((resolve) => setTimeout(resolve));
    setUps.forEach((setUp) => setUp());
    const tab = await first;
    expect(await second).toBe(tab);
    expect(slider.createTab).toHaveBeenCalledTimes(1);
    expect(slider.history).toEqual([settings, tab]);
  });
});

describe('openSettingsTab: a screen of the left column opened from the chat on a narrow window', () => {
  class ColumnTab {
    public middlewareHelper = getMiddleware();
    public open = vi.fn(() => Promise.resolve());
  }

  const settle = () => new Promise<void>((resolve) => setTimeout(resolve));

  const setup = (narrow: {isMobile?: boolean, isFloatingLeftSidebar?: boolean}, history: object[] = []) => {
    const slider = makeTabStackSlider(history);
    const chat = {peerId: 5};
    const selectTab = vi.fn((id: APP_TABS) => {
      document.body.classList.toggle(LEFT_COLUMN_ACTIVE_CLASSNAME, id === APP_TABS.CHATLIST);
      return Promise.resolve();
    });
    registerHotReloadGuard({appSidebarLeft: slider, appImManager: {chat, selectTab}} as any);
    const restore = {isMobile: mediaSizes.isMobile, isFloatingLeftSidebar: mediaSizes.isFloatingLeftSidebar};
    Object.assign(mediaSizes, {isMobile: false, isFloatingLeftSidebar: false}, narrow);
    document.body.classList.remove(LEFT_COLUMN_ACTIVE_CLASSNAME);
    onTestFinished(() => {
      Object.assign(mediaSizes, restore);
      document.body.classList.remove(LEFT_COLUMN_ACTIVE_CLASSNAME);
      registerHotReloadGuard({appSidebarLeft: undefined, appImManager: undefined} as any);
    });
    return {slider, chat, selectTab};
  };

  test('the column hidden (a phone, a floating column closed): it comes into view; the screen closed, the chat comes back', async() => {
    for(const narrow of [{isMobile: true}, {isFloatingLeftSidebar: true}]) {
      const {slider, selectTab} = setup(narrow);
      const tab = openSettingsTab(slider as any, ColumnTab as any) as unknown as ColumnTab;
      await settle();
      expect(selectTab.mock.calls).toEqual([[APP_TABS.CHATLIST]]);
      slider.history.length = 0;
      tab.middlewareHelper.destroy();
      expect(selectTab.mock.calls).toEqual([[APP_TABS.CHATLIST], [APP_TABS.CHAT]]);
      document.body.classList.remove(LEFT_COLUMN_ACTIVE_CLASSNAME);
    }
  });

  test('opened over a screen the chat was opened from (Archived Chats): the screen closed back to it, the chat comes back', async() => {
    const archive = {};
    const {slider, selectTab} = setup({isMobile: true}, [archive]);
    const tab = openSettingsTab(slider as any, ColumnTab as any) as unknown as ColumnTab;
    await settle();
    expect(selectTab.mock.calls).toEqual([[APP_TABS.CHATLIST]]);
    slider.history.splice(slider.history.indexOf(tab), 1);
    tab.middlewareHelper.destroy();
    expect(selectTab.mock.calls).toEqual([[APP_TABS.CHATLIST], [APP_TABS.CHAT]]);
  });

  test('another screen of the column left open meanwhile: the screen closing brings nothing back', async() => {
    const archive = {};
    const {slider, selectTab} = setup({isMobile: true}, [archive]);
    const tab = openSettingsTab(slider as any, ColumnTab as any) as unknown as ColumnTab;
    await settle();
    slider.history.splice(0, slider.history.length, archive, {});
    tab.middlewareHelper.destroy();
    expect(selectTab.mock.calls).toEqual([[APP_TABS.CHATLIST]]);
  });

  test('the person went to another chat meanwhile: the screen closing brings nothing back', async() => {
    const {slider, selectTab} = setup({isMobile: true});
    const tab = openSettingsTab(slider as any, ColumnTab as any) as unknown as ColumnTab;
    await settle();
    (hotReloadGuard.appImManager as any).chat = {peerId: 6};
    slider.history.length = 0;
    tab.middlewareHelper.destroy();
    expect(selectTab.mock.calls).toEqual([[APP_TABS.CHATLIST]]);
  });

  test('the chat back after the screen: one Back entry of the chat, however many round trips', async() => {
    const {slider, selectTab} = setup({isMobile: true});
    const navigations = (appNavigationController as any).navigations as {type: string}[];
    const chatEntries = () => navigations.filter((item) => item.type === 'im').length;
    const kept = navigations.splice(0);
    onTestFinished(() => void navigations.splice(0, navigations.length, ...kept));
    let tabId = APP_TABS.CHAT;
    const pushChatEntry = () => appNavigationController.pushItem({type: 'im', onPop: () => {}});
    selectTab.mockImplementation((id: APP_TABS) => {
      document.body.classList.toggle(LEFT_COLUMN_ACTIVE_CLASSNAME, id === APP_TABS.CHATLIST);
      if(id > tabId && id < APP_TABS.PROFILE) pushChatEntry();
      tabId = id;
      return Promise.resolve();
    });
    pushChatEntry();
    for(let i = 0; i < 3; ++i) {
      const tab = openSettingsTab(slider as any, ColumnTab as any) as unknown as ColumnTab;
      await settle();
      slider.history.length = 0;
      tab.middlewareHelper.destroy();
      expect(tabId).toBe(APP_TABS.CHAT);
      expect(chatEntries()).toBe(1);
    }
  });

  test('the chat back after the screen: its Back entry stays under what the chat kept going (a paused recording\'s)', async() => {
    const {slider, selectTab} = setup({isMobile: true});
    const navigations = (appNavigationController as any).navigations as {type: string}[];
    const kept = navigations.splice(0);
    onTestFinished(() => void navigations.splice(0, navigations.length, ...kept));
    selectTab.mockImplementation((id: APP_TABS) => {
      document.body.classList.toggle(LEFT_COLUMN_ACTIVE_CLASSNAME, id === APP_TABS.CHATLIST);
      if(id === APP_TABS.CHAT) appNavigationController.pushItem({type: 'im', onPop: () => {}});
      return Promise.resolve();
    });
    const chatEntry = {type: 'im' as const, onPop: () => {}};
    const recordingEntry = {type: 'voice' as const, onPop: () => false};
    appNavigationController.pushItem(chatEntry);
    appNavigationController.pushItem(recordingEntry as any);

    const tab = openSettingsTab(slider as any, ColumnTab as any) as unknown as ColumnTab;
    await settle();
    slider.history.length = 0;
    tab.middlewareHelper.destroy();
    expect(selectTab.mock.calls).toEqual([[APP_TABS.CHATLIST], [APP_TABS.CHAT]]);
    expect(navigations).toEqual([chatEntry, recordingEntry]);
  });

  test('the column comes into view only once the screen is in it, with its Back entry: not while it sets itself up, not for one that never comes', async() => {
    for(const comes of [true, false]) {
      const {slider, selectTab} = setup({isMobile: true});
      let done: () => void;
      class SlowTab extends ColumnTab {
        public open = vi.fn(() => new Promise<void>((resolve) => done = resolve));
      }
      const tab = openSettingsTab(slider as any, SlowTab as any);
      await settle();
      expect(selectTab).not.toHaveBeenCalled();
      if(!comes) slider.history.splice(slider.history.indexOf(tab), 1);
      done();
      await settle();
      expect(selectTab.mock.calls).toEqual(comes ? [[APP_TABS.CHATLIST]] : []);
      document.body.classList.remove(LEFT_COLUMN_ACTIVE_CLASSNAME);
    }
  });

  test('the person gone back to the list or to another chat while it sets itself up: it is not shown there', async() => {
    for(const goes of ['back', 'another chat', 'stays'] as const) {
      const {slider, selectTab} = setup({isMobile: true});
      slider.createTab.mockImplementation((ctor: any) => new ctor());
      let done: () => void;
      class SlowTab extends ColumnTab {
        public openMiddleware: () => boolean;
        public open = vi.fn(() => new Promise<void>((resolve) => done = () => {
          if(!this.openMiddleware || this.openMiddleware()) slider.history.push(this);
          resolve();
        }));
      }
      const tab = openSettingsTab(slider as any, SlowTab as any);
      await settle();
      if(goes === 'back') document.body.classList.add(LEFT_COLUMN_ACTIVE_CLASSNAME);
      else if(goes === 'another chat') (hotReloadGuard.appImManager as any).chat = {peerId: 6};
      done();
      await settle();
      expect(slider.history).toEqual(goes === 'stays' ? [tab] : []);
      expect(selectTab.mock.calls).toEqual(goes === 'stays' ? [[APP_TABS.CHATLIST]] : []);
      document.body.classList.remove(LEFT_COLUMN_ACTIVE_CLASSNAME);
    }
  });

  test('the column in view (a wide window, or the list shown): nothing moves', async() => {
    for(const shown of [false, true]) {
      const {slider, selectTab} = setup(shown ? {isMobile: true} : {});
      if(shown) document.body.classList.add(LEFT_COLUMN_ACTIVE_CLASSNAME);
      const tab = openSettingsTab(slider as any, ColumnTab as any) as unknown as ColumnTab;
      await settle();
      tab.middlewareHelper.destroy();
      expect(selectTab).not.toHaveBeenCalled();
    }
  });
});

describe('the settings search: Settings left while the section sets itself up', () => {
  const makeSlowSlider = () => {
    let setUp: () => void;
    const shown: object[] = [];
    class SlowTab extends SliderSuperTab {
      public static getInitArgs?: () => any;
      constructor() {
        super(undefined);
        this.managers = {} as any;
        this.slider = {selectTab: (tab: object) => shown.push(tab), deleteTab: () => {}} as any;
      }

      public init() {
        return new Promise<void>((resolve) => setUp = resolve);
      }
    }
    const slider = {...makeTabStackSlider([]), createTab: vi.fn((ctor: any) => new ctor())};
    return {SlowTab, slider, shown, setUp: () => setUp()};
  };

  test('Settings left, then the screen asked for again before it is set up (the composer\'s ⚙): it is shown', async() => {
    for(const again of ['unconditional', 'wanted'] as const) {
      const {SlowTab, slider, shown, setUp} = makeSlowSlider();
      const search = getMiddleware();
      const first = showSettingsTab(slider as any, SlowTab as any, search.get());
      search.destroy();
      const settings = getMiddleware();
      const second = showSettingsTab(slider as any, SlowTab as any, again === 'wanted' ? settings.get() : undefined);
      expect(slider.createTab).toHaveBeenCalledTimes(1);
      setUp();
      const tab = await second;
      expect(tab).toBeInstanceOf(SlowTab);
      expect(shown).toEqual([tab]);
      expect(await first).toBeUndefined();
    }
  });

  test('without a payload or with one: the section is not shown, and nothing is answered', async() => {
    for(const withPayload of [false, true]) {
      const {SlowTab, slider, shown, setUp} = makeSlowSlider();
      if(withPayload) SlowTab.getInitArgs = () => ({});
      registerHotReloadGuard({tabs: {SlowTab}} as any);
      const settings = new OtherTab();
      const middlewareHelper = getMiddleware();
      const opened = openSectionTab('SlowTab', slider as any, settings as any, middlewareHelper.get());
      await Promise.resolve();
      await Promise.resolve();
      expect(slider.createTab).toHaveBeenCalledTimes(1);
      middlewareHelper.destroy();
      setUp();
      expect(await opened).toBeUndefined();
      expect(shown).toEqual([]);
    }
  });
});

