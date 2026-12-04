import {expect, Page} from '@playwright/test';
import {trackBrowserErrors} from './accessibility.helpers';
import {closeStory, openStory, preparePopupSandbox, takeStoryPart} from './popupSandbox.helpers';
import {test} from './workerContext';

const SHOWN_TIMEOUT = 10_000;
const LAYOUT_SETTLE = 300;
// The sweep is split into parts that run in parallel (takeStoryPart): walked in one piece it was
// most of this suite's time.
const PARTS = Number(process.env.POPUP_STORY_PARTS) || 8;

/*
 * Opens every popup the sandbox knows about and asserts it actually renders.
 *
 * The sandbox (`src/components/popupSandbox`, entered with `?popups=1`) answers every manager call
 * from local fixtures, so this needs no session, no authorization and no Telegram traffic — a plain
 * dev server is enough. That makes it a cheap regression net over every popup in the app: one that
 * starts throwing on construction, or never reaches its visible state, fails here.
 *
 * Every story is walked twice: with full animations and with reduced ones (AGENTS.md "Animation
 * levels"). The second walk is what catches a popup that waits for a `transitionend` or an
 * `animationend` its CSS fires only with full animations - it opens, and then never leaves.
 *
 * This covers the FIXTURE source only. The panel's other source — the signed-in session's own data,
 * run against the real managers — needs an authorized preview and has no e2e yet; its write guard is
 * covered by `src/tests/popupSandboxLiveManagers.test.ts` instead.
 */

/**
 * What the popup shell promises about the layout it assembles, asserted on whatever popup is open.
 *
 * All of it is measured relatively — one box against another, never against the viewport — so a
 * popup still running its open transform, or one of its own, reads the same as a settled one.
 *
 * Every rule here stands for a bug that shipped: a body pulled out of its scroll by a margin meant
 * for the container (the whole popup stopped scrolling), a card's shadow cut off at the edge that
 * clips it, a divider that vanished when the scroll stopped drawing it, an end state left stale
 * from before the popup was visible.
 */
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

  // A footer in the flow ends where the popup does. A floating one is free to sit elsewhere —
  // `forward` keeps its footer translated out of sight until there is something to send.
  if(container && shadedFooter) {
    const gap = round(container.getBoundingClientRect().bottom - shadedFooter.getBoundingClientRect().bottom);
    if(Math.abs(gap) > 1) complaints.push(`flow footer sits ${gap}px off the popup's bottom`);
  }

  // The body inside a scroll is the scrolled content: it starts where the scroll does, and anything
  // taller than the scrollport is reachable by scrolling rather than simply cut off.
  const body = scroll?.querySelector(':scope > .popup-body') as HTMLElement;
  if(scroll && body) {
    const escaped = round(scroll.getBoundingClientRect().top - body.getBoundingClientRect().top);
    if(escaped > 1) complaints.push(`body starts ${escaped}px above its scroll`);

    const overflow = round(body.getBoundingClientRect().height - scroll.clientHeight);
    const canScroll = scroll.scrollHeight - scroll.clientHeight;
    if(overflow > 1 && canScroll <= 1) complaints.push(`body overflows its scroll by ${overflow}px with nothing to scroll`);
  }

  // The scroll lends the footer below it a few pixels of room for the shadow of the last card —
  // and hands them straight back, so the pair has to cancel out or the layout moves.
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

  // The line between the content and the footer is drawn from this state, so it has to be the
  // scroll's actual one — a popup is laid out while still hidden, where it can read differently.
  if(scroll && shadedFooter) {
    const atEnd = scroll.scrollHeight - scroll.clientHeight <= 1;
    if(shadedFooter.classList.contains('scrolled-end') !== atEnd) {
      complaints.push(`footer reads ${atEnd ? 'mid-scroll while the scroll cannot move' : 'settled while the scroll still has ' + (scroll.scrollHeight - scroll.clientHeight) + 'px to go'}`);
    }
  }

  // A row of buttons does not shade itself, so the scroll draws that border instead.
  if(scroll && popup.querySelector('.popup-buttons') && !scroll.classList.contains('scrollable-y-bordered-bottom')) {
    complaints.push('scroll above a row of buttons draws no border against it');
  }

  // A card that ends where its content ends needs room for the shadow it paints below itself.
  // Only at the end of the scroll: anywhere else the card's edge is a scroll position, and a list
  // still filling itself passes through every position on its way.
  popup.querySelectorAll('.sidebar-left-section').forEach((section) => {
    // a card that is not rendered (a screen of a stack under another one, `display: none`) paints no shadow, and its
    // zero-sized box would read as no room at all
    if(!section.getClientRects().length || getComputedStyle(section).boxShadow === 'none') return;

    for(let clipper = section.parentElement; clipper && popup.contains(clipper); clipper = clipper.parentElement) {
      const style = getComputedStyle(clipper);
      if(style.overflowY === 'visible' && style.overflowX === 'visible') continue;

      const atEnd = clipper.scrollHeight - clipper.clientHeight - clipper.scrollTop <= 1;
      const clipEdge = clipper.getBoundingClientRect().bottom - (parseFloat(style.borderBottomWidth) || 0);
      const room = round(clipEdge - section.getBoundingClientRect().bottom);
      if(atEnd && room >= 0 && room < shadowReach) {
        complaints.push(`a card's shadow is cut off: ${room}px of room inside .${clipper.className.split(' ')[0]}`);
      }

      break;
    }
  });

  // What a floating footer takes out of the content has to be at least as tall as the footer is.
  const placeholder = popup.querySelector('.popup-footer-placeholder') as HTMLElement;
  const floatingFooter = popup.querySelector('.popup-footer-floating') as HTMLElement;
  if(placeholder && floatingFooter) {
    const short = round(floatingFooter.getBoundingClientRect().height - placeholder.getBoundingClientRect().height);
    if(short > 0.5) complaints.push(`floating footer is ${short}px taller than the room reserved for it`);
  }

  return complaints;
}

/** Complaints that survive a second look — content that settles late is not a violation. */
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

for(const reduced of [false, true]) for(let part = 0; part < PARTS; ++part) test(`every popup story opens and becomes visible (part ${part + 1}/${PARTS}${reduced ? ', reduced animations' : ''})`, async({page}) => {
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
      // a story that is not a popup (the sign-in cards own the screen) names its own proof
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

/*
 * The promo slide of the premium/business popup is a `.tabs-tab` whose `active` class is set
 * imperatively by TransitionSlider, while its own `not-bottom` / header classes are reactive.
 * Binding both through `class=` made Solid rewrite className wholesale on the first scroll and
 * drop `active`, collapsing the popup to an empty grey sheet. Scrolling to the bottom is the only
 * way to see it, so it is asserted here rather than in the walk above.
 *
 * Only the business story is used: both popups share this slide, and it is the one whose feature
 * list overflows under the sandbox fixtures (`premium/boarding` gets a four-feature promo order
 * from the mock app config and fits without scrolling).
 */
test('premium/business keeps its content after scrolling to the bottom', async({page}) => {
  await page.goto('/?popups=1');
  await page.waitForFunction(() => !!window.popupSandbox, null, {timeout: 30_000});
  await page.evaluate(() => window.popupSandbox.ready());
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
  // The header only fades in once scrolled past 100px — proof the handler ran at all.
  await expect(tab.locator('.popup-header')).toHaveClass(/\bis-visible\b/);
});

/**
 * A message read in a group but not reacted to has one list, its readers'. The popup picks its first
 * list before the close button joins the strip of lists, and counted from the strip that button took
 * the only list for itself: the readers' tab was never chosen and the popup showed an empty sheet.
 */
test('reactedList/read shows who read the message', async({page}) => {
  await page.goto('/?popups=1');
  await page.waitForFunction(() => !!window.popupSandbox, null, {timeout: 30_000});
  await page.evaluate(() => window.popupSandbox.ready());
  await page.evaluate(() => window.popupSandbox.open('reactedList/read'));

  const rows = page.locator('.popup-reacted-list .tabs-tab.active .chatlist-chat');
  await expect(rows).toHaveCount(2, {timeout: SHOWN_TIMEOUT});
  await expect(rows.first()).toBeVisible();
});
