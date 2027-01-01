import type {Page, TestInfo} from '@playwright/test';
import {fontsLoaded} from '../popupSandbox.helpers';
import {recordModules} from '../hotRerun.helpers';
import {waitForTestDc} from '../testDc.helpers';
import {installScroll, seenOn, walkBelow} from './scroll';
import {completeScreen, inSight, readPack, readScreen, writeScreen, type Occurrence, type Viewport} from './output';
import {HungError, NO_MARKS, replacePage, WANT, watchErrors, withDeadline} from './sandbox';
export {HungError} from './sandbox';

/*
 * What the runners of a signed-in test-DC preview share: the boot, a page-side toolbox (`window.__langShotsApp`), the
 * wait for a screen to settle, clicks by lang key, and the walk that photographs screens and survives the dev server
 * reloading the page under it.
 */

// noPfs: the test servers' media cluster refuses to bind a temporary key, and every download there waits forever
export const APP_URL = '/?langMarks=1&langShotsReadOnly=1&noSharedWorker=1&noPfs=1&noServiceWorker=1&static=0';

type StubFn = (...args: any[]) => any;

export type AppToolbox = {
  appImport: (path: string) => Promise<any>,
  sleep: (ms: number) => Promise<void>,
  /** Every occurrence under the roots, a root inside an earlier one taken once */
  scan: (roots: string[]) => Occurrence[],
  /** The centre of the `nth` place in sight where `key` is drawn, in the first root that has it, in viewport pixels */
  locate: (key: string, roots: string[], nth?: number) => {x: number, y: number} | undefined,
  /**
   * Answers `rootScope.managers[name][method](...)` in this tab from `fn` until `unstubManagers`. It goes in where every
   * manager proxy, bound or not, hands its call to the worker, so nothing reaches the worker for that method.
   */
  stubManager: (name: string, method: string, fn: StubFn, options?: {cached?: boolean}) => Promise<void>,
  /** The stubs go; the guards against the walks' writes (`GUARDS`) stay */
  unstubManagers: () => void,
  stubMessageLookups: () => Promise<void>,
  injectMessages: (all: any[], shown: any[]) => Promise<void>,
  /** The id of the group or the channel the walks own (`KEPT_TITLES` of langShotsAnonymize.ts), 0 without one: it may stand in the archive, or in a page of dialogs that did not come */
  ownChat: (kind: 'group' | 'channel') => Promise<number>,
  setPremium: (value: boolean) => Promise<() => Promise<void>>,
  /** The right column with the profile of the peer whose chat is being opened */
  showProfile: (peerId: number) => Promise<void>,
  /**
   * Scrolls to the nearest place out of sight of a key not in `seen` (of `only` when it is given), in the scroller it
   * stands in; answers the keys it went for, nothing when there are none left
   */
  scrollToUnseen: (roots: string[], seen: string[], only?: string) => string[] | undefined,
  /** Popups, context menus and the media viewer closed as a dismissal closes them: no button of theirs is pressed */
  dismissOverlays: () => Promise<void>
};

declare global {
  interface Window {
    __langShotsApp?: AppToolbox;
  }
}

/** Runs in the page: installs `window.__langShotsApp` */
const installToolbox = (trace: boolean) => {
  // Playwright compiles specs to CommonJS, which would turn a literal `import()` into a `require` the page lacks
  const dynamicImport = new Function('url', 'return import(url)') as (url: string) => Promise<any>;
  // once a module was hot-updated the app holds it under a `?t=` URL: a bare `import()` of the path would evaluate a second copy
  const appImport = (path: string) => {
    const loaded = performance.getEntriesByType('resource').map(({name}) => name)
    .filter((name) => new URL(name).pathname === path).pop();
    return dynamicImport(loaded || path);
  };
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const stubs = new Map<string, {fn: StubFn, cached?: boolean}>();
  // * the walks open the account's own chats and screens: what opening or leaving one writes (read marks, views, read
  // * metrics, a sponsored message seen, a privacy screen's save on close) is not sent
  const GUARDS = [
    ...['readHistory', 'readAllHistory', 'readMessages', 'markDialogUnread', 'incrementMessageViews', 'reportReadMetrics', 'viewSponsoredMessage', 'sendText', 'clearHistory', 'deleteMessages', 'togglePeerMute', 'editPeerFolders', 'setTyping']
    .map((method) => 'appMessagesManager.' + method),
    ...['setPrivacy', 'setGlobalPrivacySettings', 'setGlobalPrivacyFlags'].map((method) => 'appPrivacyManager.' + method),
    ...['sendVote', 'setPollVoteRestriction'].map((method) => 'appPollsManager.' + method),
    ...['votePost', 'forgetDismissal', 'reportEvent', 'releaseEvent', 'setInterests', 'keepHiddenChannels', 'keepFeedChannels', 'readAddedFeed'].map((method) => 'appNewsManager.' + method),
    ...['editChannelNews', 'removeChannelFromNews', 'leaveChannelFromChats', 'joinChannel'].map((method) => 'appChatsManager.' + method),
    'appReactionsManager.clearRecentReactions',
    'monoforumDialogsStorage.toggleSuggestedPostApproval',
    'appProfileManager.toggleNoForwards',
    'appTranslationsManager.togglePeerTranslations',
    'appUsersManager.updateEmojiStatus',
    'appDraftsManager.saveDraft',
    'appDraftsManager.syncDraft',
    'appAccountManager.resetAuthorization',
    'appPaymentsManager.reportPremiumPromoShown',
    'appPaymentsManager.sendStarsForm'
  ];
  let wrapped: (...args: any[]) => any;

  window.__langShotsApp = {
    appImport,
    sleep,
    stubMessageLookups: async() => {
      const {stubManager} = window.__langShotsApp!;
      const proxy = (window as any).apiManagerProxy;
      await stubManager('appMessagesManager', 'getMessageByPeer', (peerId: PeerId, mid: number) => proxy.getMessageByPeer(peerId, mid));
      await stubManager('appMessagesManager', 'fetchMessageReplyTo', (): undefined => undefined);
      await stubManager('appReactionsManager', 'getMessagesReactions', (): undefined => undefined);
    },
    injectMessages: async(all, shown) => {
      const proxy = (window as any).apiManagerProxy;
      const [{default: rootScope}, {seedMirror}, {joinDeepPath}, {default: isLegacyMessageId}] = await Promise.all([
        appImport('/src/lib/rootScope.ts'),
        appImport('/src/components/popupSandbox/bootstrapState.ts'),
        appImport('/src/helpers/object/setDeepProperty.ts'),
        appImport('/src/lib/appManagers/utils/messageId/isLegacyMessageId.ts')
      ]);
      for(const message of all) {
        const storage = isLegacyMessageId(message.mid) ?
          proxy.getGlobalHistoryMessagesStorage() :
          proxy.getHistoryMessagesStorage(message.peerId);
        seedMirror('messages', joinDeepPath(storage, message.mid), message);
      }
      for(const message of shown) rootScope.dispatchEventSingle('history_multiappend', message);
    },
    ownChat: async(kind) => {
      const [{KEPT_TITLES}, {default: rootScope}] = await Promise.all([
        appImport('/src/lib/debug/langShotsAnonymize.ts'),
        appImport('/src/lib/rootScope.ts')
      ]);
      const {appUsersManager, appChatsManager} = rootScope.managers;
      // * the server finds it by the name it has there, and answers with the one it is shown under
      const named = 'LangShots ' + kind;
      const {my_results} = await appUsersManager.searchContacts(named, 50);
      const chats = await Promise.all(my_results.filter((peerId: number) => peerId < 0).map((peerId: number) => appChatsManager.getChat(-peerId)));
      const ids = chats.filter((chat: any) => chat?._ === 'channel' && chat.title === KEPT_TITLES[named] && chat.pFlags.creator &&
        !!chat.pFlags.broadcast === (kind === 'channel')).map((chat: any) => +chat.id);
      return ids.length ? Math.min(...ids) : 0;
    },
    showProfile: async(peerId) => {
      const slider = (window as any).appSidebarRight;
      for(let i = 0; i < 40 && slider.sharedMediaTab?.peerId !== peerId; ++i) await sleep(250);
      // * a page just started loads the profile's code first
      await Promise.race([slider.toggleSidebar(true), sleep(15000)]);
      if(slider.sharedMediaTab?.peerId !== peerId || !document.body.classList.contains('is-right-column-shown')) {
        throw new Error(`the profile of ${peerId} is not shown in 25 s`);
      }
    },
    setPremium: async(value) => {
      const {default: rootScope} = await appImport('/src/lib/rootScope.ts');
      const previous = rootScope.premium;
      const set = async(next: boolean) => {
        if(rootScope.premium === next) return;
        rootScope.premium = next;
        rootScope.dispatchEventSingle('premium_toggle', next);
        // The sidebar checks the passcode asynchronously before replacing its header buttons.
        await Promise.all((window as any).appImManager.dispatchResultableEvent('premium_toggle', next));
      };
      await set(value);
      return () => set(previous);
    },
    scrollToUnseen: (roots, seen, only) => window.__langShotsScroll!.toUnseen(roots, seen, only ? [only] : undefined),
    scan: (roots) => window.__langMarks!.roots(roots).flatMap((root) => window.__langMarks!.scan(root)),
    locate: (key, roots, nth = 0) => {
      for(const root of window.__langMarks!.roots(roots)) {
        const occurrence = window.__langMarks!.lookup(root).filter((occurrence) => occurrence.key === key && occurrence.visible && occurrence.inViewport && occurrence.shown)[nth];
        if(!occurrence) continue;
        // * the part the screen shows: the centre of a line cut at its box's edge may lie past the control
        const {x, y, w, h} = occurrence.shown!;
        return {x: x + w / 2 - scrollX, y: y + h / 2 - scrollY};
      }
    },
    stubManager: async(name, method, fn, options) => {
      // * the running app's own: an import may be another copy (a preview serving its bundle), whose calls none makes
      const apiManagerProxy = (window as any).apiManagerProxy;
      if(!apiManagerProxy) throw new Error('the app\'s manager proxy is not on the page');
      if(!wrapped || apiManagerProxy.invoke !== wrapped) {
        const original = apiManagerProxy.invoke;
        wrapped = function(this: any, type: string, payload: any, ack?: boolean, ...rest: any[]) {
          const stub = type === 'manager' && stubs.get(payload.name + '.' + payload.method);
          if(!stub) return original.call(this, type, payload, ack, ...rest);
          const result = Promise.resolve().then(() => stub.fn(...payload.args));
          return ack ? Promise.resolve({cached: !!stub.cached, result}) : result;
        };
        apiManagerProxy.invoke = wrapped;
      }
      if(apiManagerProxy.invoke !== wrapped) throw new Error('the manager stubs did not stick');
      stubs.set(name + '.' + method, {fn, cached: options?.cached});
    },
    unstubManagers: () => {
      stubs.clear();
      for(const name of GUARDS) stubs.set(name, {fn: () => {
        if(trace) console.info('[langshots] blocked in page:', name);
      }});
    },
    dismissOverlays: async() => {
      const [{default: PopupElement}, {default: contextMenuController}] = await Promise.all([
        appImport('/src/components/popups/indexTsx.tsx'),
        appImport('/src/helpers/contextMenuController.ts')
      ]);
      contextMenuController.close();
      for(const popup of [...(PopupElement.POPUPS || [])]) popup.hide?.();
      if(PopupElement.POPUPS?.length) {
        await sleep(400);
        for(const popup of [...PopupElement.POPUPS]) popup.destroy?.();
      }
    }
  };
};

/** Runs in the page before its scripts: drops the dev server's update and reload messages */
const ignoreHotUpdates = () => {
  const NativeWebSocket = window.WebSocket;
  window.WebSocket = class extends NativeWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      if(![protocols].flat().includes('vite-hmr')) return;
      const addEventListener = this.addEventListener.bind(this);
      this.addEventListener = (type: string, listener: any, options?: any) => addEventListener(type, type !== 'message' ? listener : (event: MessageEvent) => {
        try {
          const {type} = JSON.parse(event.data);
          // * a module the page loads after this from the dev server comes as a second copy of what it imports
          // * (langPack with no strings among them: key names drawn): the walk takes such a screen again on a fresh page
          if(type === 'update' || type === 'full-reload') (window as any).__langShotsSourcesChanged = true;
          if(['update', 'full-reload', 'prune', 'custom'].includes(type)) return;
        } catch{}
        listener(event);
      }, options);
    }
  };
};

const hotUpdatesIgnored = new WeakSet<Page>();

/** Only a preview with the worker guard and a single test-DC seed may start a signed-in walk. */
export async function bootApp(page: Page) {
  // A dev server reloads every page it serves when a module that cannot be hot-updated is edited, and a boot of this
  // account takes minutes: the walk's page keeps the code it loaded, as the e2e server does.
  if(!hotUpdatesIgnored.has(page)) {
    // The badge comes too late: by then an older preview may already have sent receipts.
    await page.route(APP_URL, async(route) => {
      const response = await route.fetch({maxRedirects: 0});
      if(!response.ok() || !(await response.text()).includes('<meta name="langshots-read-only" content="1">')) {
        await route.fulfill({status: 403, contentType: 'text/plain', body: 'Missing read-only test preview'});
        return;
      }
      await route.fulfill({response});
    });
    if(process.env.LANGSHOTS_TRACE) {
      page.on('console', (message) => {
        if(message.text().startsWith('[langshots]')) console.log(message.text());
      });
      page.on('pageerror', (error) => console.log('[langshots] error in page:', error.stack || error));
    }
    await recordModules(page);
    await page.addInitScript(ignoreHotUpdates);
    // the app starts in the pack's language, as with a language it kept: what it labels once at the start is labelled in it
    const pack = readPack();
    if(pack) await page.addInitScript((pack) => (window as any).__langMarksStartPack = pack, pack);
    hotUpdatesIgnored.add(page);
  }
  const response = await page.goto(APP_URL);
  if(!response?.ok()) throw new Error('langshots:app requires a read-only capable, single-account test-DC preview');
  // the walks import modules by their source paths; a bundled server has only those the app has already opened
  const module = await page.request.get('/src/tests/helpers/dialogFilter.ts');
  if(!module.headers()['content-type']?.includes('javascript')) throw new Error('langshots:app needs a preview started with --unbundled');
  await waitForTestDc(page, 'langshots:app');
  await page.addStyleTag({content: HIDDEN});
  await page.evaluate(installScroll);
  await page.evaluate(installToolbox, !!process.env.LANGSHOTS_TRACE);
  // * the guards from the start: the wrapper goes in with a first stub, and unstubManagers leaves the guards alone
  await page.evaluate(async() => {
    await window.__langShotsApp!.stubManager('appMessagesManager', 'readHistory', (): undefined => undefined);
    window.__langShotsApp!.unstubManagers();
  });

  await page.waitForFunction(() => !!window.__langMarks, null, {timeout: 15_000});
  // a module of the marks edited while the page loads can leave `ready` pending for good
  await page.evaluate(() => Promise.race([
    window.__langMarks!.ready,
    new Promise((resolve, reject) => setTimeout(() => reject(new Error('window.__langMarks.ready did not settle in 60 s')), 60_000))
  ]));
  const pack = readPack();
  if(pack && !(await page.evaluate((code) => document.documentElement.lang === code, pack.lang_code))) {
    throw new Error(`the app did not start in the pack's language (${pack.lang_code})`);
  }
  return true;
}

/** Animations that end have ended under `moving`, and the text under `roots` has stopped changing (some comes from the network) */
export async function settledRoots(page: Page, roots: string[], moving: string[] = roots) {
  await page.waitForFunction((moving) => {
    return moving.flatMap((selector) => [...document.querySelectorAll(selector)]).every((element) =>
      element.getAnimations({subtree: true}).every((animation) =>
        animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity));
  }, moving, {timeout: 10_000}).catch(() => {});
  const text = () => page.evaluate((roots) => roots.map((selector) =>
    [...document.querySelectorAll(selector)].map((element) => (element as HTMLElement).innerText).join('\n')).join('\n'), roots)
  .catch(() => '');
  let previous = '';
  for(let i = 0; i < 20; ++i) {
    await page.waitForTimeout(400);
    const current = await text();
    if(current && current === previous) break;
    previous = current;
  }
  // * bounded: a face that never ends loading must not hold the walk past its screen
  await fontsLoaded(page, 10_000).catch(() => {});
}

/** A type or lint error anywhere in the checkout puts it over the page, and over every screenshot */
export function hasErrorOverlay(page: Page) {
  return page.locator('vite-error-overlay').count().then((count) => count > 0, () => false);
}

/** Clicks the visible text of `key`, looked for in `roots` in their order, once it is drawn (a tab fills in from the network) */
// * the place is taken once it holds still (as flows.ts takes it): a menu still growing in moves its items
/** Scrolls to `key` when it stands out of sight, as on a phone it may */
export async function revealKey(page: Page, key: string, roots: string[], nth = 0) {
  if(page.viewportSize()!.width >= 600) return;
  const located = await page.waitForFunction(({key, roots, nth}) => !!window.__langShotsApp!.locate(key, roots, nth), {key, roots, nth}, {timeout: 2_000})
  .then(() => true, () => false);
  if(located) return;
  await page.evaluate(({key, roots}) => window.__langShotsApp!.scrollToUnseen(roots, [], key), {key, roots});
  await page.waitForTimeout(350);
}

/** Where the phrase stands once it stands still: a menu grows, and takes in more items, after it is open */
export async function steadyPoint(page: Page, key: string, roots: string[], nth = 0) {
  await revealKey(page, key, roots, nth);
  const handle = await page.waitForFunction(({key, roots, nth}) => {
    const located = window.__langShotsApp!.locate(key, roots, nth);
    const point = located && `${located.x},${located.y}`;
    const held = point && (window as any).__langShotsClickAt === point;
    (window as any).__langShotsClickAt = point;
    return held && located;
  }, {key, roots, nth}, {timeout: 10_000, polling: 150})
  .catch((): undefined => undefined);
  const point = await handle?.jsonValue();
  if(!point) throw new Error(`"${key}" is not on the screen to be clicked`);
  return point;
}

export async function clickKey(page: Page, key: string, roots: string[], nth = 0) {
  const {x, y} = await steadyPoint(page, key, roots, nth);
  await page.mouse.click(x, y);
}

// the account's own GIFs, shared photos and people's stories: plain tiles stand in for them
const HIDDEN = `.test-dc-badge {display: none !important}
  .gif img, .gif video, .gif canvas, .search-super-item.grid-item img, .search-super-item.grid-item video, .search-super-item.grid-item canvas {opacity: 0 !important}
  .gif, .search-super-item.grid-item {background: linear-gradient(135deg, #8fd3f4, #84fab0) !important}`;
const SCREEN_DEADLINE = 90_000;
const MAX_SCROLLED = 7;

export type AppScreen<S> = {
  /** The item of the screen id, `<surface>--<item>--<viewport>` */
  item: string,
  /** Brings the screen up; a thrown error is the reason it was not photographed */
  open: (steps: S) => Promise<void>,
  /** Where its strings are looked for */
  roots?: string[]
};

/**
 * Photographs every screen: `open`, settle, scan, picture, then `back`. A screen the dev server's reload or error overlay
 * cut into is taken again on a fresh page, twice at most.
 */
export async function walkScreens<S>({page, testInfo, surface, screens, makeSteps, roots, back, boot, marked}: {
  page: Page,
  testInfo: TestInfo,
  surface: string,
  screens: AppScreen<S>[],
  makeSteps: (page: Page) => S,
  roots: string[],
  back: (page: Page) => Promise<boolean>,
  /** Starts the page anew; false when it came up without marks */
  boot: (page: Page) => Promise<boolean>,
  /** What the boot before the walk answered */
  marked: boolean
}) {
  const initialSize = page.viewportSize();
  const restoreSize = async(page: Page) => {
    const {width, height} = page.viewportSize()!;
    if(width === initialSize!.width && height === initialSize!.height) return;
    await page.setViewportSize(initialSize!);
    await page.waitForTimeout(300);
  };
  const seen = new Set<string>();
  const restart = async() => {
    page = await replacePage(page);
    takeErrors = watchErrors(page);
    marked = await boot(page);
  };
  let takeErrors = watchErrors(page);
  // * the account's own name on a picture is somebody's
  const isAnonymous = (page: Page) => page.evaluate(() => {
    const {rootScope, apiManagerProxy} = window as any;
    return apiManagerProxy.getUser(rootScope.myId)?.first_name === 'Alex';
  }).catch(() => false);
  const capture = async(page: Page, screen: AppScreen<S>) => {
    const screenRoots = screen.roots || roots;
    let problem: string | undefined;
    let occurrences: Occurrence[] = [];
    try {
      await screen.open(makeSteps(page));
      await settledRoots(page, screenRoots);
      if(marked) occurrences = await page.evaluate((roots) => window.__langShotsApp!.scan(roots), screenRoots);
      else problem = NO_MARKS;
    } catch(err) {
      if(err instanceof HungError) throw err;
      if(process.env.LANGSHOTS_TRACE) console.log('[langshots]', err);
      problem = (err as Error).message.split('\n')[0];
    }

    const reloaded = await page.evaluate(() => !window.__langShotsApp || !!(window as any).__langShotsSourcesChanged).catch(() => true);
    const interrupted = reloaded ? 'the page reloaded or its sources changed under it' :
      await hasErrorOverlay(page) ? 'the dev server\'s error overlay covers the page' : '';
    if(!problem && !await isAnonymous(page)) problem = 'the account shows under its own name';
    const isBlank = () => !inSight(occurrences).length && 'none of the app\'s phrases is in sight';
    problem ||= isBlank() || undefined;
    if(!interrupted && !problem) {
      const {width: w, height: h} = page.viewportSize()!;
      const viewport: Viewport = {name: testInfo.project.name, w, h};
      const theme = await page.evaluate(() => document.documentElement.classList.contains('night') ? 'night' : 'day');
      const errors = takeErrors();
      const shot = await writeScreen(page, {surface, item: screen.item, viewport, theme, occurrences, errors, roots: screenRoots, partial: true});
      problem = shot ? isBlank() || undefined : 'its screenshot failed';
      if(!problem) {
        seenOn(occurrences, page.viewportSize()!).forEach((key) => seen.add(key));
        if(testInfo.project.name !== 'desktop-tall') {
          await walkBelow(page, {roots: screenRoots, seen, only: WANT, most: MAX_SCROLLED, write: (occurrences, part) => writeScreen(page, {
            surface, item: `${screen.item}.part${part}`, viewport, theme, occurrences, errors, roots: screenRoots
          })});
        }
        completeScreen(surface, screen.item, testInfo.project.name);
      }
    }
    return {interrupted, problem};
  };
  const captured: string[] = [];
  const failed: string[] = [];
  let overlaid = false;

  for(const screen of screens) {
    // * a walk cut short goes on where it stopped
    const taken = readScreen(surface, screen.item, testInfo.project.name);
    if(taken) {
      for(let part = 2, occurrences: Occurrence[] | undefined = taken; occurrences; occurrences = readScreen(surface, `${screen.item}.part${part++}`, testInfo.project.name)) {
        seenOn(occurrences, initialSize!).forEach((key) => seen.add(key));
      }
      captured.push(screen.item);
      continue;
    }

    for(let attempt = 1; ; ++attempt) {
      page.setDefaultTimeout(30_000);
      takeErrors();
      let interrupted = '';
      let problem: string | undefined;
      let discard = false;
      try {
        ({interrupted, problem} = await withDeadline(capture(page, screen), SCREEN_DEADLINE));
      } catch(err) {
        problem = (err as Error).message.split('\n')[0];
        discard = true;
      }

      if(interrupted) {
        console.log(`LANGSHOTS ${screen.item}: ${interrupted} (attempt ${attempt})`);
        await restart();
        if(attempt < 3) continue;
        failed.push(`${screen.item}: ${interrupted}`);
        overlaid ||= interrupted.includes('overlay');
        break;
      }

      if(problem) {
        failed.push(`${screen.item}: ${problem}`);
        console.log(`LANGSHOTS ${screen.item}: ${problem}`);
        const {width: w, height: h} = page.viewportSize()!;
        if(!discard && await isAnonymous(page)) await withDeadline(writeScreen(page, {
          surface, item: screen.item, viewport: {name: testInfo.project.name, w, h}, theme: 'day', occurrences: [], errors: [problem], failed: problem
        }), SCREEN_DEADLINE).catch(() => {});
      } else captured.push(screen.item);

      // * a screen that did not come may have left the page stuck, and every one after it would wait in vain
      const left = !discard && !problem && await withDeadline(back(page), SCREEN_DEADLINE).catch(() => false);
      if(left) await restoreSize(page);
      else await restart();
      break;
    }
  }

  return {page, captured, failed, overlaid};
}
