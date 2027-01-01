// First import on purpose — see the note in `bootstrapState.ts`.
import './bootstrapState';
import {createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import rootScope from '@lib/rootScope';
import I18n from '@lib/langPack';
import PopupElementTsx, {destroyPopups} from '@components/popups/indexTsx';
import contextMenuController from '@helpers/contextMenuController';
import PopupSandboxPanel from './sandbox';
import {installSandboxEnvironment, getLiveManagers, getMockManagers, getSandboxHash, setSandboxHash, useLiveManagers, useMockManagers, watchForEdits, watchSandboxHash} from './environment';
import {isLiveSession} from './bootstrapState';
import {createLiveContext, mockContext, PopupStoryContext, StoryPeerKind} from './context';
import {getStories, getStory, PopupStory} from './registry';
import {nextStory, storyGuard} from './waitForElement';
import './stories';

export type SandboxDataSource = 'fixtures' | 'live';

const [activeId, setActiveId] = createSignal('');
const [unhandled, setUnhandled] = createSignal<string[]>([]);
const [dataSource, setDataSourceSignal] = createSignal<SandboxDataSource>('fixtures');
const [liveGaps, setLiveGaps] = createSignal<StoryPeerKind[]>([]);
const [allowWrites, setAllowWritesSignal] = createSignal(false);
const [droppedOverrides, setDroppedOverrides] = createSignal(false);

let liveContext: PopupStoryContext;
let restoreManagers: (() => void) | undefined;

/** Only the standalone sandbox owns the URL; over a running app the hash belongs to the app. */
let ownsLocationHash = false;

let revertStoryManagers: (() => void) | undefined;
let readyPromise: Promise<void>;
let showPromise: Promise<void> | undefined;
let closePanel: (() => void) | undefined;

let closeSurface: (() => void) | undefined;

export function closeAllPopups() {
  nextStory();
  const surface = closeSurface;
  closeSurface = undefined;
  surface?.();

  // * a menu lives outside the popups, and a story that opened one would leave it over the next story
  contextMenuController.close();
  destroyPopups();
}

function contextFor(story: PopupStory) {
  return dataSource() === 'live' && !story.fixtureOnly ? liveContext : mockContext;
}

const trackCall = (set: typeof setUnhandled) => ({manager, method}: {manager: string, method: string}) => {
  const name = `${manager}.${method}`;
  set((names) => (names.includes(name) ? names : [...names, name]));
};

export async function openStory(story: PopupStory) {
  await installSandboxEnvironment();

  if(dataSource() === 'live' && !story.fixtureOnly) await refreshLiveContext();

  const ctx = contextFor(story);
  const live = ctx.isLive;

  closeAllPopups();
  revertStoryManagers?.();
  revertStoryManagers = undefined;

  restoreManagers?.();
  restoreManagers = live ? useLiveManagers(allowWrites()) : useMockManagers();

  setUnhandled([]);
  setDroppedOverrides(live && !!story.managers);
  if(live) {
    getLiveManagers().onBlocked = trackCall(setUnhandled);
  } else {
    const controller = getMockManagers();
    const handlers = typeof(story.managers) === 'function' ? story.managers(ctx) : story.managers;
    revertStoryManagers = handlers && controller.override(handlers);
    controller.onUnhandled = trackCall(setUnhandled);
  }

  setActiveId(story.id);
  if(ownsLocationHash) setSandboxHash(story.id);

  const current = storyGuard();
  const onClose = (cleanup: () => void) => {
    if(current()) closeSurface = cleanup;
    else cleanup();
  };
  const teardown = await story.open(ctx, onClose);
  if(typeof teardown === 'function') onClose(teardown);
}

async function refreshLiveContext() {
  const resolved = await createLiveContext();
  liveContext = resolved.context;
  setLiveGaps(resolved.gaps);
  return liveContext;
}

export async function setDataSource(source: SandboxDataSource) {
  if(source === 'live') {
    if(!isLiveSession || !rootScope.myId) throw new Error('popupSandbox: live data needs a signed-in session');
    await refreshLiveContext();
  }

  setDataSourceSignal(source);
}

export function setAllowWrites(value: boolean) {
  setAllowWritesSignal(value);
  if(dataSource() === 'live') getLiveManagers().allowWrites = value;
}

async function mountPanel(onClose?: () => void) {
  const restoreOnUninstall = await installSandboxEnvironment();
  // The app's top level, which a popup's <SolidJSHotReloadGuardProvider> hands out — no bootstrapIm registers it
  // here when the sandbox owns the page or opens over the sign-in screens. Before `ready()` resolves, since a
  // fixture may open a popup without a story. Not a static import: the sandbox's own modules would then wait for
  // the whole app's, and so would the service worker's install.
  await import('@lib/solidjs/hotReloadGuardValue');

  const container = document.createElement('div');
  document.body.append(container);
  const dispose = render(() => PopupSandboxPanel({
    onOpen: (story) => { openStory(story); },
    onClose,
    activeId,
    unhandled,
    canGoLive: isLiveSession && !!rootScope.myId,
    canSetTheme: !isLiveSession,
    dataSource,
    setDataSource: (source: SandboxDataSource) => { setDataSource(source); },
    liveGaps,
    droppedOverrides,
    allowWrites,
    setAllowWrites
  }), container);

  return () => {
    closeAllPopups();
    revertStoryManagers?.();
    revertStoryManagers = undefined;
    restoreManagers?.();
    restoreManagers = undefined;
    restoreOnUninstall();
    dispose();
    container.remove();
  };
}

export function startPopupSandbox() {
  return readyPromise ??= (async() => {
    ownsLocationHash = true;
    watchForEdits();
    const close = await mountPanel();
    const {default: MarkupTooltip} = await import('@components/chat/markupTooltip');
    const {default: showDatePickerPopup} = await import('@components/popups/datePicker');
    MarkupTooltip.getInstance().handleSelection();
    MarkupTooltip.showDatePickerPopup = showDatePickerPopup;

    const openFromHash = (id = getSandboxHash()) => {
      const story = getStory(id);
      // Closing nested menus can restore the current hash through browser
      // history. It must not reopen the same story the user is closing.
      return story && story.id !== activeId() && openStory(story);
    };

    const stopWatchingHash = watchSandboxHash(openFromHash);
    closePanel = () => {
      stopWatchingHash();
      ownsLocationHash = false;
      close();
    };

    await openFromHash();
  })();
}

export function showPopupSandbox() {
  // The guard has to be in place before the first await — two calls in the same tick would
  // otherwise both get past it and mount a panel each.
  return showPromise ??= (async() => {
    const unwatch = watchForEdits(true);
    const unmount = await mountPanel(() => {
      showPromise = undefined;
      closePanel = undefined;
      close();
    });
    const close = () => {
      unwatch?.();
      unmount();
    };

    closePanel = close;
  })();
}

export function hidePopupSandbox() {
  showPromise = undefined;
  closePanel?.();
  closePanel = undefined;
}

export const popupSandbox = {
  ready: () => startPopupSandbox(),
  show: showPopupSandbox,
  hide: hidePopupSandbox,
  list: () => getStories().map(({id, title, group, surface}) => ({id, title, group, surface})),
  open: async(id: string) => {
    const story = getStory(id);
    if(!story) throw new Error(`popupSandbox: unknown story "${id}"`);
    await openStory(story);
  },
  closePopups: closeAllPopups,
  setDirection: (dir: 'ltr' | 'rtl') => I18n.forceRTL(dir === 'rtl'),
  setDataSource,
  setAllowWrites,
  calls: () => (dataSource() === 'live' ? getLiveManagers()?.calls : getMockManagers().calls) ?? [],
  unhandled: () => (dataSource() === 'live' ? getLiveManagers()?.blocked : getMockManagers().unhandled) ?? []
};

(self as any).popupSandbox = popupSandbox;
