import type SidebarSlider from '@components/slider';
import type SliderSuperTab from '@components/sliderTab';
import type {SliderSuperTabConstructable} from '@components/sliderTab';
import {type Middleware, getMiddleware} from '@helpers/middleware';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import mediaSizes from '@helpers/mediaSizes';
import appNavigationController from '@components/appNavigationController';
import bringTabForward, {BroughtTab} from '@components/bringTabForward';
import {type AccountSession, getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {APP_TABS, LEFT_COLUMN_ACTIVE_CLASSNAME} from '@lib/appColumns';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

type OpeningTab<T extends SliderSuperTab = SliderSuperTab> = BroughtTab<T> & {session: AccountSession, callers?: Middleware[]};
// Tabs join the slider stack only after open() finishes, so keep pending opens discoverable separately and scoped to their account session.
const opening: WeakMap<SidebarSlider, Map<SliderSuperTabConstructable<any>, OpeningTab>> = new WeakMap();

function bringSettingsTab<T extends SliderSuperTab>(
  slider: SidebarSlider,
  ctor: SliderSuperTabConstructable<T>,
  middleware?: Middleware
) {
  const fromChat = getChatOverHiddenColumn(slider);
  const asked = middleware;
  if(fromChat) {
    middleware = getMiddleware().get(() => fromChat.stays() && (!asked || asked()));
  }

  const brought = bringTabForward<T>(slider, (tab) => tab instanceof ctor, () => {
    let inFlight = opening.get(slider);
    const session = getAccountSession();
    const pending = inFlight?.get(ctor);
    if(pending && pending.session === session && !isSessionLeaving(session)) {
      openFor(pending, middleware);
      return pending as OpeningTab<T>;
    }

    const tab = slider.createTab(ctor);
    const pendingTab: Omit<OpeningTab<T>, 'shown'> = {tab, session};
    if(middleware) {
      pendingTab.callers = [middleware];
      (tab as SliderSuperTab).openMiddleware = getMiddleware().get(() => !!pendingTab.callers?.some((caller) => caller()));
    }

    const shown = (tab as SliderSuperTab).open();
    const brought: OpeningTab<T> = Object.assign(pendingTab, {shown});
    if(!inFlight) opening.set(slider, inFlight = new Map());
    inFlight.set(ctor, brought);
    forgetSettledRequest(inFlight, ctor, brought, shown);
    return brought;
  });

  if(fromChat) revealLeftColumn(slider, brought, fromChat);
  return brought;
}

function openFor(brought: OpeningTab, middleware?: Middleware) {
  if(!middleware) {
    brought.callers = undefined;
    brought.tab.openMiddleware = undefined;
  } else {
    brought.callers?.push(middleware);
  }
}

const isLeftColumnHidden = () => (mediaSizes.isMobile || mediaSizes.isFloatingLeftSidebar) &&
  !document.body.classList.contains(LEFT_COLUMN_ACTIVE_CLASSNAME);

type ChatOverHiddenColumn = {chat: typeof hotReloadGuard.appImManager.chat, peerId: PeerId, stays: () => boolean};

function getChatOverHiddenColumn(slider: SidebarSlider): ChatOverHiddenColumn | undefined {
  const {appSidebarLeft, appImManager} = hotReloadGuard;
  if(!appSidebarLeft || slider !== (appSidebarLeft as SidebarSlider) || !isLeftColumnHidden()) {
    return;
  }

  const chat = appImManager.chat;
  const peerId = chat?.peerId;
  return {
    chat,
    peerId,
    stays: () => appImManager.chat === chat && chat?.peerId === peerId && isLeftColumnHidden()
  };
}

function revealLeftColumn(slider: SidebarSlider, {tab, shown}: BroughtTab, {chat, peerId, stays}: ChatOverHiddenColumn) {
  const {appImManager} = hotReloadGuard;
  const {classList} = document.body;
  // the tab's own: once it is filled, a hot update ends what is left there
  const {middlewareHelper} = tab;
  // Wait for the settings tab to install its Back entry before revealing the column, or Back can reach the paused recording beneath it.
  void shown.then((result) => {
    if(result === false || !slider.getHistory().includes(tab) || !stays()) {
      return;
    }

    const history = slider.getHistory();
    const under = history.slice(0, history.indexOf(tab));
    void appImManager.selectTab(APP_TABS.CHATLIST);
    if(peerId) middlewareHelper.get().onClean(() => {
      const left = slider.getHistory();
      if(
        appImManager.chat !== chat ||
        chat.peerId !== peerId ||
        !classList.contains(LEFT_COLUMN_ACTIVE_CLASSNAME) ||
        left.length !== under.length ||
        left.some((other, index) => other !== under[index])
      ) {
        return;
      }

      // The original chat Back entry is still under the paused recording's entry, so remove only the duplicate added on return.
      const kept = appNavigationController.findItemByType('im')?.item;
      void appImManager.selectTab(APP_TABS.CHAT);
      const added = kept && appNavigationController.findItem((item) => item.type === 'im' && item !== kept);
      if(added) appNavigationController.removeItem(added.item);
    });
  });
}

/** Opens a settings screen, or brings back the copy already open instead of stacking a second one. */
export default function openSettingsTab<T extends SliderSuperTab>(
  slider: SidebarSlider,
  ctor: SliderSuperTabConstructable<T>
): T {
  const {tab, shown} = bringSettingsTab(slider, ctor);
  void shown;
  return tab;
}

/** The same, resolving once the screen is shown: with nothing when a tab over the open copy refused to close, or `middleware` said no. */
export async function showSettingsTab<T extends SliderSuperTab>(
  slider: SidebarSlider,
  ctor: SliderSuperTabConstructable<T>,
  middleware?: Middleware
): Promise<T | undefined> {
  const {tab, shown} = bringSettingsTab(slider, ctor, middleware);
  return (await shown) === false || (middleware && !middleware()) ? undefined : tab;
}
