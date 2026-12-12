import AxeBuilder from '@axe-core/playwright';
import {expect, Page} from '@playwright/test';

/** Change the rendered mode without persisting fixture settings or contacting Telegram. */
export async function setIncreasedContrast(page: Page, enabled: boolean) {
  await page.evaluate(async(enabled) => {
    const [{appSettings, setAppSettingsSilent}, {default: rootScope}, {joinDeepPath}] = await Promise.all([
      window.e2eImport('/src/stores/appSettings.ts'),
      window.e2eImport('/src/lib/rootScope.ts'),
      window.e2eImport('/src/helpers/object/setDeepProperty.ts')
    ]);
    setAppSettingsSilent('increaseContrast', enabled);
    rootScope.dispatchEvent('settings_updated', {key: joinDeepPath('settings', 'increaseContrast'), value: enabled, settings: appSettings});
  }, enabled);
  await expect.poll(() => page.locator('html').evaluate((element) => element.classList.contains('high-contrast'))).toBe(enabled);
}

export function trackBrowserErrors(page: Page) {
  const pageErrors: string[] = [];
  const renderErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.stack || error.message || String(error)));
  // Our Solid fork reports render failures separately from window.onerror.
  page.on('console', (message) => {
    if(message.type() === 'error' && message.text().startsWith('solid error')) {
      renderErrors.push(message.text().split('\n')[0]);
    }
  });
  return {pageErrors, renderErrors};
}

export async function moveClient(page: Page, intoFrame: boolean) {
  return page.evaluate(async(intoFrame) => {
    const moduleURL = '/src/components/clientPip.tsx';
    const {moveAppToWindow, moveAppBack} = await window.e2eImport(moduleURL);
    if(!intoFrame) {
      moveAppBack();
      return true;
    }
    const frame = document.createElement('iframe');
    frame.id = 'a11y-other-window';
    frame.style.cssText = 'width:430px;height:760px;border:0';
    document.body.append(frame);
    return moveAppToWindow(frame.contentWindow);
  }, intoFrame);
}

/** Hold until the UI has settled: at 300ms a `fade-2` transition is half done and axe reads blended colours. */
export async function settleForMeasurement(page: Page, include?: string) {
  /*
   * `page.evaluate` with a selector, not a locator: these suites set no action timeout and a locator never
   * comes back on some roots (`#column-right` with the profile open). The wait is capped: a paused animation
   * never resolves `finished`. The root is waited for separately, or axe runs against an include that has not
   * rendered yet ("No elements found for include").
   */
  if(include) {
    await page.locator(include).first().waitFor({state: 'attached', timeout: 30_000});
  }

  await page.evaluate(async(selector) => {
    // Every match, not the first: a scan's include can name several elements (stacked popups).
    const elements = selector ? Array.from(document.querySelectorAll(selector)) : [document.body];
    if(!elements.length) return;
    const transitions = elements.flatMap((element) => element.getAnimations({subtree: true}))
    .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime));
    const settled = Promise.all(transitions.map((animation) => animation.finished.catch(() => {})));
    await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, 5000))]);
  }, include);
}

/**
 * An axe scan of `include` (the whole page without it). Legacy mode skips the blank page per scan but
 * reaches same-origin frames only, so a surface holding a frame (mini app, payment verification) keeps the default.
 */
export async function createAxeBuilder(page: Page, include?: string) {
  const builder = new AxeBuilder({page});
  if(include) builder.include(include);
  if(!await page.locator(include ?? 'body').locator('iframe').count()) builder.setLegacyMode();
  return builder;
}

export async function expectNoA11yViolations(page: Page, include?: string) {
  await settleForMeasurement(page, include);
  const {violations} = await (await createAxeBuilder(page, include)).analyze();
  const details = violations.map(({help, id, impact, nodes}) => {
    const targets = nodes.map(({target, failureSummary}) => `${target.join(' ')}: ${failureSummary}`).join(', ');
    return `[${impact ?? 'unknown'}] ${id}: ${help} (${targets})`;
  }).join('\n');
  expect(violations.length, details || 'Axe reported accessibility violations').toBe(0);
}

/**
 * A real mouse press on an element that is on screen: `.first()` picks a hidden twin, and the chat list
 * opens a chat on a mouse sequence. Returns whether there was anything to click.
 */
export async function clickVisible(page: Page, selector: string, opts?: {button?: 'right', last?: boolean}) {
  const shown = page.locator(selector).filter({visible: true});
  if(!(await shown.count())) return false;
  const target = opts?.last ? shown.last() : shown.first();
  // Both waits need their own deadline: no action timeout is set, and an animated avatar never stops moving.
  await target.scrollIntoViewIfNeeded({timeout: 8000}).catch(() => {});
  await target.click({button: opts?.button, timeout: 8000}).catch(() => {});
  return true;
}
