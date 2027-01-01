import {expect, test, type Page} from '@playwright/test';
import {bootApp, revealKey, settledRoots, walkScreens, type AppScreen} from './app';
import {finishRun, startRun} from './output';
import {STATES, type Helpers, type Steps} from './settingsStates';
import {setPremiumInTab} from './settingsStatesExtra';

/*
 * Every Settings section of the search index, opened the way the search opens it, on a signed-in preview of a
 * test-DC account, then the states inside them (`settingsStates.ts`). Only opens and closes screens: nothing is
 * switched or saved.
 */

// LANGSHOTS_SECTIONS=a,b narrows the walk to those section ids, LANGSHOTS_STATES=a,b (or `Prefix*`) to those states;
// either set alone skips the other half
const ONLY = process.env.LANGSHOTS_SECTIONS?.split(',');
const ONLY_STATES = process.env.LANGSHOTS_STATES?.split(',');
const MIN_SIDEBAR_WIDTH = 320;
const ACTIVE_TAB = '#column-left .sidebar-slider-item.active';
// what a state may put over the column; a popup or a menu first, so that a click by key finds it before the tab under it
const STATE_ROOTS = ['.popup', '.btn-menu.active', ACTIVE_TAB, '.toasts-container'];

type SectionPlan = {id: string, skip?: string};

/** Runs in the page, after `bootApp` installed `window.__langShotsApp` */
const installSettingsHelpers = () => {
  const {appImport, sleep, dismissOverlays} = window.__langShotsApp!;

  const getSettings = async() => {
    const {hotReloadGuard, hotReloadGuardReady} = await appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx');
    await hotReloadGuardReady();
    const slider = (window as any).appSidebarLeft;
    const ctor = hotReloadGuard.tabs.AppSettingsTab;
    let settingsTab = slider.getTab(ctor);
    if(!settingsTab) {
      settingsTab = slider.createTab(ctor);
      await settingsTab.open();
    }
    return {slider, settingsTab, tabs: hotReloadGuard.tabs};
  };

  let cleanups: (() => void | Promise<void>)[] = [];

  (window as any).__langShotsSettings = {
    async helpers(): Promise<Helpers> {
      const {slider, tabs} = await getSettings();
      const {default: rootScope} = await appImport('/src/lib/rootScope.ts');
      return {
        slider,
        tabs,
        rootScope,
        appImport,
        sleep,
        channelId: async(matches) => {
          const {dialogsStorage, appChatsManager} = rootScope.managers;
          for(const {peerId} of await dialogsStorage.getCachedDialogs()) {
            if(peerId >= 0) continue;
            const chat = await appChatsManager.getChat(-peerId);
            if(chat?._ === 'channel' && matches(chat)) return +chat.id;
          }
          return 0;
        },
        open: async(name, ...args) => {
          const tab = slider.createTab(tabs[name]);
          await tab.open(...args);
          return tab;
        },
        onCleanup: (fn) => cleanups.push(fn),
        userId: async(username) => (await rootScope.managers.appUsersManager.resolveUsername(username))?.id
      };
    },

    async plan(): Promise<SectionPlan[]> {
      const [{default: generated}, {getSection, getSectionChain}] = await Promise.all([
        appImport('/src/lib/settingsSearch/generated.ts'),
        appImport('/src/lib/settingsSearch/registry.ts')
      ]);
      // * shown by their states, of made-up data, alone: the account's sessions show its devices and addresses, and
      // * opening two-step verification may send its email again
      const ownData = new Set(['AppActiveSessionsTab', 'AppActiveWebSessionsTab', 'AppTwoStepVerificationTab']);
      return generated.sections.map(({id}: {id: string}) => {
        if(!getSection(id)) return {id, skip: 'non-navigable section or ancestor'};
        if(id === 'AppSpeechToTextTab') return {id, skip: 'its states show it, with a made-up list of models: the servers may give none'};
        const owner = getSectionChain(id).find((key: string) => ownData.has(key));
        if(owner) return {id, skip: `the account's own data (${owner}): its states show it made up`};
        return {id};
      });
    },

    /** Resolves with a note to log when another screen stands in its place, throws when the section does not open */
    async open(id: string): Promise<string | void> {
      const {slider, settingsTab} = await getSettings();
      if(!await slider.closeTabsUntilTab(settingsTab)) throw new Error('Settings could not be returned to');
      if(id === 'AppSettingsTab') return;
      const {openSectionTab} = await appImport('/src/lib/settingsSearch/openers.ts');
      // a section behind a password (two-step verification) resolves only once the password is entered
      const gated = Symbol();
      // * an opening given up on is told so: a late tab would stand over the next section's screen
      let waited = true;
      const tab = await Promise.race([
        openSectionTab(id, slider, settingsTab, () => waited),
        new Promise((resolve) => setTimeout(() => resolve(gated), 15_000))
      ]);
      if(tab === gated) waited = false;
      const top = slider.getHistory().at(-1);
      if(tab === gated) {
        if(top === settingsTab) throw new Error('not opened in 15 s');
        const title = top.container?.querySelector('.sidebar-header__title')?.textContent?.trim() || '';
        return `stands behind the screen "${window.__langMarks?.strip(title) ?? title}", photographed instead`;
      }
      if(!tab) throw new Error('not opened: unavailable for this account or browser');
      if(top !== tab) throw new Error('opened, but is not the top tab');
    },

    /**
     * Back to Settings without answering anything: the overrides of the state go, popups and menus are closed as a
     * dismissal closes them, and the screens that would ask before letting go of unsaved changes are let go without
     * asking, so nothing is saved. False when something may be left.
     */
    async back() {
      const {slider, settingsTab} = await getSettings();
      const ran = cleanups;
      cleanups = [];
      let clean = true;
      for(const fn of ran.reverse()) {
        try {
          await fn();
        } catch{
          clean = false;
        }
      }

      await dismissOverlays();
      for(const tab of slider.getHistory()) {
        if(typeof tab === 'object' && tab !== settingsTab) tab.isConfirmationNeededOnClose = undefined;
      }
      const closed = await Promise.race([
        slider.closeTabsUntilTab(settingsTab),
        new Promise((resolve) => setTimeout(() => resolve(false), 10_000))
      ]);
      return closed && clean;
    }
  };
};

function makeSteps(page: Page): Steps {
  const settle = () => settledRoots(page, STATE_ROOTS, ['#column-left', ...STATE_ROOTS]);
  const steps: Steps = {
    page,
    run: (fn, arg) => page.evaluate(async({source, arg}) => {
      const h = await (window as any).__langShotsSettings.helpers();
      return new Function('h', 'arg', `return (${source})(h, arg)`)(h, arg);
    }, {source: fn.toString(), arg}),
    click: async(key, nth = 0) => {
      await settle();
      await revealKey(page, key, STATE_ROOTS, nth);
      const point = await page.waitForFunction(({key, roots, nth}) => {
        const point = window.__langShotsApp!.locate(key, roots, nth);
        // a popup is only ever looked at: a click in one could answer it
        return point && {...point, inPopup: !!document.elementFromPoint(point.x, point.y)?.closest('.popup')};
      }, {key, roots: STATE_ROOTS, nth}, {timeout: 10_000}).then((handle) => handle.jsonValue(), (): undefined => undefined);
      if(!point) throw new Error(`"${key}" is not on the screen to be clicked`);
      if(point.inPopup) throw new Error(`"${key}" is in a popup, which the walk never answers`);
      await page.mouse.click(point.x, point.y);
      await settle();
    },
    type: async(key, text) => {
      await steps.click(key);
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type(text, {delay: 20});
      await page.waitForTimeout(1500);
      await settle();
    },
    settle
  };
  return steps;
}

test.afterAll(() => {
  finishRun();
});

test('Settings sections', async({page}, testInfo) => {
  const {width, height} = page.viewportSize()!;
  startRun({runner: 'settings', viewport: {name: testInfo.project.name, w: width, h: height}});

  const boot = async(page: Page) => {
    await page.addInitScript((width) => localStorage.setItem('sidebar-left-width', '' + width), MIN_SIDEBAR_WIDTH);
    const marked = await bootApp(page);
    await page.evaluate(installSettingsHelpers);
    return marked;
  };
  const marked = await boot(page);
  const columnWidth = await page.evaluate(() => document.querySelector('#column-left')!.getBoundingClientRect().width);
  console.log(`LANGSHOTS left column ${columnWidth}px, marks ${marked ? 'on' : 'missing'}`);
  expect(columnWidth, 'the left column stands at its narrowest width').toBe(Math.min(width, 600) === width ? width : MIN_SIDEBAR_WIDTH);

  let plan: SectionPlan[] = await page.evaluate(() => (window as any).__langShotsSettings.plan());
  if(ONLY || ONLY_STATES) plan = plan.filter(({id}) => ONLY?.includes(id));
  const states = STATES.filter(({id}) => (!ONLY && !ONLY_STATES) || ONLY_STATES?.some((pattern) =>
    pattern.endsWith('*') ? id.startsWith(pattern.slice(0, -1)) : id === pattern));
  const skipped = plan.filter(({skip}) => skip);

  const screens: AppScreen<Steps>[] = [
    ...plan.filter(({skip}) => !skip).map(({id}): AppScreen<Steps> => ({
      item: id,
      roots: [ACTIVE_TAB],
      open: async(steps) => {
        if(id.startsWith('AppBusiness')) await setPremiumInTab(steps, true);
        const note: string = await steps.page.evaluate((id) => (window as any).__langShotsSettings.open(id), id);
        if(note) console.log(`LANGSHOTS ${id}: ${note}`);
      }
    })),
    ...states.map(({id, run, roots}): AppScreen<Steps> => ({item: id, open: run, roots}))
  ];

  const {captured, failed, overlaid} = await walkScreens({
    page,
    testInfo,
    surface: 'settings',
    screens,
    makeSteps,
    roots: STATE_ROOTS,
    back: (page) => page.evaluate(() => (window as any).__langShotsSettings.back()),
    boot,
    marked
  });

  const summary = {columnWidth, captured: captured.length, skipped, failed};
  await testInfo.attach('langshots-settings.json', {body: JSON.stringify(summary, null, 2), contentType: 'application/json'});
  console.log(`LANGSHOTS settings captured=${captured.length} skipped=${skipped.length} failed=${failed.length}`);
  for(const line of [...skipped.map(({id, skip}) => `${id}: ${skip}`), ...failed]) console.log('  ' + line);

  expect(overlaid, 'the dev server\'s error overlay kept screens from being photographed').toBe(false);
  expect(captured.length, 'the walk barely opened anything').toBeGreaterThan(screens.length / 2);
});
