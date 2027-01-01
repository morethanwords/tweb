import type {Page} from '@playwright/test';
import {test} from '../workerContext';
import {finishRun, readScreen, startRun, writeScreen, type Occurrence} from './output';
import {closeReplacement, NO_MARKS, prepare, replacePage, settled, watchErrors, withDeadline} from './sandbox';

/*
 * Screens of a surface that is reached by steps rather than opened whole (a composer's menus, an editor's tabs), on the
 * popup sandbox's page: a flow starts from `setup`, and each step goes on from the state the steps before it left.
 */

export type FlowStep = {
  /** The item of the screen id, `<surface>--<item>--<viewport>` */
  item: string,
  act?: (page: Page) => Promise<unknown>,
  /** Waited on to stop moving before the scan */
  surface?: string,
  /** As the flow's: the viewports it is taken in */
  viewports?: string[]
};

export type Flow = {
  name: string,
  /** Added to the sandbox's URL */
  query?: string,
  /** The viewports (Playwright projects) it is taken in; every one by default */
  viewports?: string[],
  beforePrepare?: (page: Page) => Promise<unknown>,
  setup?: (page: Page) => Promise<unknown>,
  steps: FlowStep[]
};

const STEP_DEADLINE = 90_000;
const CLICK_TIMEOUT = 10_000;

/**
 * Clicks (or hovers) the last visible place where `key` is drawn — the topmost layer comes last in the document — so a
 * flow finds its controls by the strings it is there to photograph, in any language and whatever the markup. The place
 * is taken once it holds still: a click into a menu that is still sliding in lands on its neighbour.
 */
export async function clickKey(page: Page, key: string, {hover = false, timeout = CLICK_TIMEOUT} = {}) {
  const handle = await page.waitForFunction((key) => {
    // * a part of it on the screen, past every box that cuts it: a point off it would click whatever is there
    const occurrence = window.__langMarks!.lookup().filter((occurrence) => occurrence.key === key && occurrence.visible && occurrence.shown).pop();
    const {x, y, w, h} = occurrence?.shown || {};
    const point = occurrence && `${x! + w! / 2 - scrollX},${y! + h! / 2 - scrollY}`;
    const held = point && (window as any).__langShotsClickAt === point;
    (window as any).__langShotsClickAt = point;
    return held && point;
  }, key, {timeout, polling: 150}).catch(() => {
    throw new Error(`"${key}" is not on the screen to be ${hover ? 'hovered' : 'clicked'}`);
  });
  const [x, y] = (await handle.jsonValue() as string).split(',').map(Number);
  const point = {x, y};
  if(hover) await page.mouse.move(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
}

/**
 * A test per flow and viewport. A step that fails — the dev server reloading the page under it among the causes — is
 * tried once more on a fresh page brought back through the steps that passed; its screen is written either way, with
 * the errors.
 */
export function defineFlows({runner, surface, flows}: {runner: string, surface: string, flows: Flow[]}) {
  // a worker whose every flow was skipped for its viewport has no run to finish
  let started = false;
  test.afterAll(() => {
    if(started) finishRun();
  });

  for(const flow of flows) test(`${surface}: ${flow.name}`, async({page}, testInfo) => {
    const viewportName = testInfo.project.name;
    test.skip(!!flow.viewports && !flow.viewports.includes(viewportName), 'not taken in this viewport');
    test.setTimeout(flow.steps.length * STEP_DEADLINE * 2 + 120_000);
    const steps = flow.steps.filter((step) => !step.viewports || step.viewports.includes(viewportName));
    const {width, height} = page.viewportSize()!;
    const viewport = {name: viewportName, w: width, h: height};
    startRun({runner, viewport});
    started = true;
    // a rerun of the same run picks up where a killed one stopped
    if(steps.every(({item}) => readScreen(surface, item, viewportName))) return;

    const firstPage = page;
    const passed: FlowStep[] = [];
    // A locator can survive navigation. Keep an abandoned attempt on its own page and publish only a completed result.
    const run = async(target: Page, step: FlowStep, marked: boolean | undefined) => {
      if(marked === undefined) {
        await flow.beforePrepare?.(target);
        marked = await prepare(target, flow.query);
        await flow.setup?.(target);
        for(const previous of passed) await previous.act?.(target);
        await target.evaluate(() => (window as any).__langShotsFlow = true);
      }
      await step.act?.(target);
      await settled(target, step.surface || 'body');
      if(!await target.evaluate(() => !!(window as any).__langShotsFlow)) throw new Error('the page reloaded under the step');
      const occurrences = marked ? await target.evaluate(() => window.__langMarks!.scan()) : [];
      return {marked, occurrences};
    };

    let marked: boolean | undefined;
    let takeErrors = watchErrors(page);
    try {
      for(const step of steps) {
        let occurrences: Occurrence[] = [];
        let errors: string[] = [];
        let failed: string | undefined;
        for(let attempt = 1; attempt <= 2; ++attempt) {
          errors = [];
          failed = undefined;
          const target = page;
          let abandoned = false;
          try {
            const result = await withDeadline(run(target, step, marked), STEP_DEADLINE, () => abandoned = true);
            marked = result.marked;
            occurrences = result.occurrences;
            if(!marked) errors.push(failed = NO_MARKS);
            passed.push(step);
            break;
          } catch(err) {
            errors.push(failed = `attempt ${attempt}: ${(err as Error).message.split('\n')[0]}`);
            marked = undefined;
            errors.push(...takeErrors());
            if(abandoned) {
              page = await replacePage(target);
              takeErrors = watchErrors(page);
            }
          }
        }
        errors.push(...takeErrors());
        // * one that came out before is gone through only for what comes after it
        if(!readScreen(surface, step.item, viewportName)) await writeScreen(page, {surface, item: step.item, viewport, theme: 'day', occurrences, errors, failed});
      }
    } finally {
      await closeReplacement(page, firstPage);
    }
  });
}
