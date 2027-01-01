import {expect, Page} from '@playwright/test';
import {closeStory, openStory, preparePopupSandbox, takeStoryPart, trackBrowserErrors} from './popupSandbox.helpers';
import {test} from './workerContext';

const SHOWN_TIMEOUT = 10_000;
const LAYOUT_SETTLE = 300;
const PARTS = Number(process.env.POPUP_STORY_PARTS) || 8;

// Use the popup's own boxes as references so its opening transform cannot make a viewport comparison fail.
function collectLayoutComplaints() {
  const popup = [...document.querySelectorAll('.popup.active')].pop() as HTMLElement;
  if(!popup) return [] as string[];

  // Inlined rather than shared with the test: this function is serialized into the page, where
  // nothing from this file exists. How far past its own box a card paints (`--section-box-shadow`
  // is 1px down, 4px wide).
  const shadowReach = 3;

  const complaints: string[] = [];
  const container = popup.querySelector('.popup-container') as HTMLElement;
  const scroll = popup.querySelector('.popup-scrollable') as HTMLElement;
  const shadedFooter = popup.querySelector('.popup-footer-shaded') as HTMLElement;
  const round = (value: number) => Math.round(value * 10) / 10;

  if(container && shadedFooter) {
    const gap = round(container.getBoundingClientRect().bottom - shadedFooter.getBoundingClientRect().bottom);
    if(Math.abs(gap) > 1) complaints.push(`flow footer sits ${gap}px off the popup's bottom`);
  }

  const body = scroll?.querySelector(':scope > .popup-body') as HTMLElement;
  if(scroll && body) {
    // Expanding a section can scroll it into view. Only content above scrollTop zero is unreachable.
    const escaped = round(scroll.getBoundingClientRect().top - body.getBoundingClientRect().top - scroll.scrollTop);
    if(escaped > 1) complaints.push(`body starts ${escaped}px above its scroll`);

    const overflow = round(body.getBoundingClientRect().height - scroll.clientHeight);
    const canScroll = scroll.scrollHeight - scroll.clientHeight;
    if(overflow > 1 && canScroll <= 1) complaints.push(`body overflows its scroll by ${overflow}px with nothing to scroll`);
  }

  popup.querySelectorAll('.popup-scrollable').forEach((element) => {
    const style = getComputedStyle(element);
    const margin = parseFloat(style.marginBottom) || 0;
    const padding = parseFloat(style.paddingBottom) || 0;
    const lendsToFooter = (element.nextElementSibling as HTMLElement)?.classList.contains('popup-footer-shaded');
    if(lendsToFooter) {
      if(margin >= 0) complaints.push('scroll above a flow footer takes no bleed');
      else if(Math.abs(padding + margin) > 0.5) complaints.push(`scroll's bleed does not cancel: ${padding}px padding against ${margin}px margin`);
    } else if(margin < -0.5) {
      complaints.push(`scroll pulls ${margin}px into whatever follows it, which is no flow footer`);
    }
  });

  if(scroll && shadedFooter) {
    const atEnd = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 1;
    if(shadedFooter.classList.contains('scrolled-end') !== atEnd) {
      complaints.push(`footer reads ${atEnd ? 'mid-scroll while the scroll cannot move' : 'settled while the scroll still has ' + (scroll.scrollHeight - scroll.clientHeight) + 'px to go'}`);
    }
  }

  if(scroll && popup.querySelector('.popup-buttons') && !scroll.classList.contains('scrollable-y-bordered-bottom')) {
    complaints.push('scroll above a row of buttons draws no border against it');
  }

  popup.querySelectorAll('.sidebar-left-section').forEach((section) => {
    if(!section.getClientRects().length || getComputedStyle(section).boxShadow === 'none') return;

    for(let clipper = section.parentElement; clipper && popup.contains(clipper); clipper = clipper.parentElement) {
      const style = getComputedStyle(clipper);
      if(style.overflowY === 'visible' && style.overflowX === 'visible') continue;

      // Check shadow clearance at the end of the scroll, since a list still filling can pass through intermediate clipping positions.
      const atEnd = clipper.scrollHeight - clipper.clientHeight - clipper.scrollTop <= 1;
      const clipEdge = clipper.getBoundingClientRect().bottom - (parseFloat(style.borderBottomWidth) || 0);
      const room = round(clipEdge - section.getBoundingClientRect().bottom);
      if(atEnd && room >= 0 && room < shadowReach) {
        complaints.push(`a card's shadow is cut off: ${room}px of room inside .${clipper.className.split(' ')[0]}`);
      }

      break;
    }
  });

  const placeholder = popup.querySelector('.popup-footer-placeholder') as HTMLElement;
  const floatingFooter = popup.querySelector('.popup-footer-floating') as HTMLElement;
  if(placeholder && floatingFooter) {
    const short = round(floatingFooter.getBoundingClientRect().height - placeholder.getBoundingClientRect().height);
    if(short > 0.5) complaints.push(`floating footer is ${short}px taller than the room reserved for it`);
  }

  return complaints;
}

async function layoutComplaints(page: Page): Promise<string[]> {
  const first = await page.evaluate(collectLayoutComplaints);
  if(!first.length) return first;

  await page.waitForTimeout(LAYOUT_SETTLE);
  return await page.evaluate(collectLayoutComplaints);
}

/** Reduced animations, as Power Saving sets them; the sandbox runs no `appImManager` to put the body's classes on. */
async function reduceAnimations() {
  const [, setAppSettings] = (window as any).useAppSettings();
  setAppSettings('liteMode', 'motion', true);
  const {default: applyAnimationLevelClasses} = await window.e2eImport('/src/helpers/dom/applyAnimationLevelClasses.ts');
  applyAnimationLevelClasses(1);
}

for(const reduced of [false, true]) for(let part = 0; part < PARTS; ++part) test(`every popup story opens and becomes visible (part ${part + 1}/${PARTS}${reduced ? ', reduced animations' : ''})`, async({page, browserName}) => {
  test.skip(reduced && browserName !== 'chromium', 'reduced-animations sweep runs on Chromium only');
  // A part still walks a slice of the registry, more than the config's per-test default allows.
  test.setTimeout(3 * 60_000);

  const {pageErrors, renderErrors} = trackBrowserErrors(page);

  await preparePopupSandbox(page);
  if(reduced) {
    await page.evaluate(reduceAnimations);
    expect(await page.evaluate(() => (window as any).liteMode.getAnimationLevel())).toBe(1);
  }

  const stories = takeStoryPart(await page.evaluate(() => window.popupSandbox.list()), part, PARTS);
  expect(stories.length).toBeGreaterThan(0);

  const failed: string[] = [];
  for(const story of stories) {
    pageErrors.length = 0;
    renderErrors.length = 0;

    const opened = await openStory(page, story.id);

    if(opened) {
      failed.push(`${story.id}: threw while opening — ${opened}`);
    } else {
      const shown = story.surface || '.popup.active';
      try {
        await expect.poll(
          () => page.evaluate((selector) => document.querySelectorAll(selector).length, shown),
          // a popup turns active a frame after it opens: the default 100/250/500ms steps waited
          // out most of a step on nearly every story
          {timeout: SHOWN_TIMEOUT, intervals: [20]}
        ).toBeGreaterThan(0);
      } catch{
        failed.push(`${story.id}: never became visible`);
      }

      if(pageErrors.length) {
        failed.push(`${story.id}: page error — ${pageErrors.join(' | ')}`);
      }

      for(const complaint of await layoutComplaints(page)) {
        failed.push(`${story.id}: ${complaint}`);
      }
    }

    // Teardown is deliberately outside the assertion window (errors reset at the top of the loop):
    // several popups model "cancelled" as a rejected promise, and closing one from a script rather
    // than through the caller's own flow leaves that rejection unhandled — the sandbox's doing.
    if(!(await closeStory(page, story, {timeout: SHOWN_TIMEOUT}))) {
      failed.push(`${story.id}: still in the DOM after closing`);
    }
    if(renderErrors.length) {
      failed.push(`${story.id}: render error — ${renderErrors.join(' | ')}`);
    }
  }

  expect(failed, `\n${failed.join('\n')}\n`).toEqual([]);
});

test('premium/business keeps its content after scrolling to the bottom', async({page}) => {
  await page.goto('/?popups=1');
  await page.waitForFunction(() => !!window.popupSandbox, null, {timeout: 30_000});
  await page.evaluate(() => window.popupSandbox.ready());
  // Use the business story because its shared promo slide overflows under the fixtures. The boarding story fits without scrolling.
  await page.evaluate(() => window.popupSandbox.open('premium/business'));

  const tab = page.locator('.popup-premium .premium-promo-tab');
  await expect(tab).toBeVisible({timeout: SHOWN_TIMEOUT});
  await expect(tab).toHaveClass(/\bactive\b/);

  const scrolled = await tab.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scrolled, 'the promo slide should overflow enough to scroll').toBeGreaterThan(0);

  await expect(tab).toHaveClass(/\bactive\b/);
  await expect(tab.locator('.popup-body')).toBeVisible();
  await expect(tab.locator('.popup-premium-features-container .row').first()).toBeVisible();
  await expect(tab.locator('.popup-header')).toHaveClass(/\bis-visible\b/);
});

test('reactedList/read shows who read the message', async({page}) => {
  await page.goto('/?popups=1');
  await page.waitForFunction(() => !!window.popupSandbox, null, {timeout: 30_000});
  await page.evaluate(() => window.popupSandbox.ready());
  await page.evaluate(() => window.popupSandbox.open('reactedList/read'));

  const rows = page.locator('.popup-reacted-list .tabs-tab.active .chatlist-chat');
  await expect(rows).toHaveCount(2, {timeout: SHOWN_TIMEOUT});
  await expect(rows.first()).toBeVisible();
});
