import {expect, type Page} from '@playwright/test';
import {PNG} from 'pngjs';
import {test} from './workerContext';
import {openStory, popupSettled, preparePopupSandbox, withoutWebGL} from './popupSandbox.helpers';
import {layoutCounter} from './performance.helpers';

const POPUP = '.popup-wallet-profile-card';
const SOURCE = '[data-wallet-profile-card-source]';
const CARD = '[data-wallet-profile-card]';
const BACKDROP = '[data-wallet-profile-card-backdrop]';
const CAPTION = '[data-wallet-profile-card-caption]';

/** the card's button, by what it says */
const actionOf = (page: Page, name = 'Send Money') => page.locator(POPUP).getByRole('button', {name, exact: true});

/** the wallet's currency, as a tab picks it */
function setCurrency(page: Page, currency: string) {
  return page.evaluate(async(currency) => {
    const {writeWalletCurrency} = await window.e2eImport('/src/components/wallet/fiat.ts');
    writeWalletCurrency(currency);
  }, currency);
}

async function expectPaintedCard(page: Page) {
  const {data, width, height} = PNG.sync.read(await page.locator(CARD).screenshot());
  let blue = 0;
  for(let i = 0; i < data.length; i += 4) {
    if(data[i + 2] > data[i] + 60 && data[i + 1] > data[i] + 30) ++blue;
  }
  // Text and a correctly sized transparent canvas do not constitute a card.
  expect(blue / (width * height)).toBeGreaterThan(.5);
}

async function openCard(page: Page, story = 'wallet/profileCard') {
  expect(await openStory(page, story)).toBeNull();
  await expect(page.locator(POPUP)).toBeVisible();
  await expect(page.locator(CARD)).toBeVisible();
  // * shown: what comes with it has started coming, for a wait on its animations to wait for
  await expect(page.locator(`${POPUP}.active`)).toHaveCount(1);
}

/** Escape, and the card is gone: focus back on its source, unless that went too */
async function closeCard(page: Page, {focus = true}: {focus?: boolean} = {}) {
  await page.keyboard.press('Escape');
  await expect(page.locator(POPUP)).toHaveCount(0);
  if(focus) await expect(page.locator(SOURCE)).toBeFocused();
}

/** A click on the source in the page: Playwright's own would wait for the opening flight to settle */
function clickSource(page: Page) {
  return page.locator(SOURCE).evaluate((source: HTMLElement) => source.click());
}

/** Holds back the card's monospace font until the returned call */
async function holdCardFonts(page: Page) {
  await page.evaluate(() => {
    const load = document.fonts.load.bind(document.fonts);
    let release: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    (window as any).releaseWalletFonts = release;
    document.fonts.load = async(...args) => {
      if(args[0].includes('Roboto Mono')) await pending;
      return load(...args);
    };
  });
  return () => page.evaluate(() => (window as any).releaseWalletFonts());
}

/** The story opened with the card's fonts held back: no card yet. The returned call lets them come */
async function openCardWithFontsHeld(page: Page) {
  const release = await holdCardFonts(page);
  expect(await openStory(page, 'wallet/profileCard')).toBeNull();
  return release;
}

/** No card comes once its fonts do, its source gone meanwhile by `goAway` */
async function expectNoCardAfter(page: Page, goAway: () => Promise<unknown>) {
  const release = await openCardWithFontsHeld(page);
  await goAway();
  await release();
  await page.waitForTimeout(300);
  await expect(page.locator(POPUP)).toHaveCount(0);
}

test('the profile card passes Axe', async({page}) => {
  const {expectNoA11yViolations} = await import('./accessibility.helpers');
  await openCard(page);
  await popupSettled(page, POPUP);
  await expectNoA11yViolations(page, POPUP);
});

test('Tab reaches the action without a close button and Escape restores focus', async({page}) => {
  await openCard(page);
  await popupSettled(page, POPUP);
  await expect(page.locator(POPUP).getByRole('button', {name: 'Close', exact: true})).toHaveCount(0);
  const action = actionOf(page);
  let reachedAction = false;
  for(let step = 0; step < 12; ++step) {
    await page.keyboard.press('Tab');
    expect(await page.locator(POPUP).evaluate((popup) => popup.contains(document.activeElement))).toBe(true);
    if(await action.evaluate((button) => button === document.activeElement)) {
      reachedAction = true;
      break;
    }
  }
  expect(reachedAction).toBe(true);
  expect((await action.boundingBox()).height).toBe(44);
  // * the caption and the button end where they stand, not where they came from
  for(const element of [action, page.locator(CAPTION)]) {
    expect(await element.evaluate((element) => getComputedStyle(element).transform)).toBe('none');
  }
  await closeCard(page);
});

test('with the keyboard layer the card is a button that opens its address\'s menu', async({page}) => {
  await openCard(page);
  await popupSettled(page, POPUP);
  const card = page.locator(POPUP).getByRole('button', {name: 'Wallet address', exact: true});
  for(let step = 0; step < 12 && !await card.evaluate((card) => card === document.activeElement); ++step) {
    await page.keyboard.press('Tab');
  }
  await expect(card).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.btn-menu.active').getByText('Copy address')).toBeVisible();
  // * the card sends by its own button: its menu leaves the send out
  await expect(page.locator('.btn-menu.active').getByText('Send Money')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.btn-menu.active')).toHaveCount(0);
  await expect(page.locator(POPUP)).toHaveCount(1);
});

test('closing after the source disappears removes the popup and releases focus', async({page}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openCard(page);
  await popupSettled(page, POPUP);
  await page.locator(SOURCE).evaluate((source) => source.remove());
  await closeCard(page, {focus: false});
  await expect(page.locator(CARD)).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.isConnected)).toBe(true);
  expect(errors).toEqual([]);
});

// * while its fonts come there is no popup at all: nothing of the card over the pill, and no hidden modal on top of
// * the one the pill is in, whose focus trap would stop while its own is not on yet
test('a card waiting for its fonts does not open after its source disappears', async({page}) => {
  await expectNoCardAfter(page, async() => {
    await page.waitForTimeout(100);
    await expect(page.locator('.popup')).toHaveCount(0);
    await page.locator(SOURCE).evaluate((source) => source.remove());
  });
});

test('nor after its source\'s column closed, left in place', async({page}) => {
  await expectNoCardAfter(page, () => page.locator(SOURCE).evaluate((source: HTMLElement) => source.inert = true));
});

test('nor once something stands over its source (a tab opened over the profile)', async({page}) => {
  try {
    await expectNoCardAfter(page, () => page.evaluate(() => {
      const cover = document.createElement('div');
      cover.dataset.walletProfileCardCover = '';
      Object.assign(cover.style, {position: 'fixed', inset: '0', zIndex: '10', background: 'white'});
      document.body.append(cover);
    }));
  } finally {
    await page.evaluate(() => document.querySelector('[data-wallet-profile-card-cover]')?.remove());
  }
});

test('a source half under something (the profile scrolled under its header) still opens the card', async({page}) => {
  expect(await openStory(page, 'wallet/profileCard')).toBeNull();
  await expect(page.locator(POPUP)).toBeVisible();
  await closeCard(page);
  await page.locator(SOURCE).evaluate((source) => {
    const rect = source.getBoundingClientRect();
    const cover = document.createElement('div');
    cover.dataset.walletProfileCardCover = '';
    Object.assign(cover.style, {position: 'fixed', left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height * .6 + 'px', zIndex: '10', background: 'white'});
    document.body.append(cover);
  });
  try {
    await clickSource(page);
    await expect(page.locator(`${POPUP}.active`)).toHaveCount(1);
    await popupSettled(page, POPUP);
    await page.keyboard.press('Escape');
    await expect(page.locator(POPUP)).toHaveCount(0);
  } finally {
    await page.evaluate(() => document.querySelector('[data-wallet-profile-card-cover]')?.remove());
  }
});

test('right to left with the sandbox\'s panel open, the story\'s pill is clear of the panel and opens the card', async({page}) => {
  // * again, with the panel kept this time
  await preparePopupSandbox(page, true, {a11y: true});
  await page.evaluate(() => window.popupSandbox.setDirection('rtl'));
  await openCard(page);
  await popupSettled(page, POPUP);
  await closeCard(page);
});

test('opened right after another story\'s popup, while that one still fades, the card opens', async({page}) => {
  await openCard(page, 'wallet/profileCardSelf');
  await popupSettled(page, POPUP);
  expect(await openStory(page, 'wallet/profileCard')).toBeNull();
  await expect(actionOf(page)).toBeVisible();
});

test('on a 320 px screen with the sandbox\'s panel open, the story\'s pill is clear of the panel', async({page}) => {
  await page.setViewportSize({width: 320, height: 640});
  await preparePopupSandbox(page, true, {a11y: true});
  await openCard(page);
  await popupSettled(page, POPUP);
});

test('pressed again while its fonts come, the source brings no second card', async({page}) => {
  const release = await openCardWithFontsHeld(page);
  await clickSource(page);
  await clickSource(page);
  await expect(page.locator(POPUP)).toHaveCount(0);
  await release();
  await expect(page.locator(`${POPUP}.active`)).toHaveCount(1);
  await popupSettled(page, POPUP);
  await expect(page.locator(POPUP)).toHaveCount(1);
  await closeCard(page);
});

test('the full opening flight does not lay out on every frame', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'LayoutCount is a Chromium CDP metric');
  await openCard(page);
  await popupSettled(page, POPUP);
  await closeCard(page);
  const layouts = await layoutCounter(page);
  await clickSource(page);
  await page.waitForFunction((selector) => {
    const card = document.querySelector(selector);
    return card?.getAnimations().some((animation) =>
      animation.playState === 'running' && Number(animation.currentTime) >= 32
    );
  }, CARD);
  expect(await page.locator(CARD).evaluate((card) =>
    card.getAnimations()[0]?.effect.getTiming().duration
  )).toBe(650);
  expect(await page.locator(POPUP).evaluate((popup) =>
    getComputedStyle(popup).getPropertyValue('--popup-transition-time').trim()
  )).toBe('340ms');
  const before = await layouts();
  await popupSettled(page, POPUP);
  // Initial sizing may finish, but the transform flight must not lay out each frame.
  expect(await layouts() - before).toBeLessThanOrEqual(6);
  // * the landed flight is let go of once its `finished` settles, a task after it stops running
  await expect.poll(() => page.locator(CARD).evaluate((card) => ({
    animations: card.getAnimations().length,
    willChange: (card as HTMLElement).style.willChange
  }))).toEqual({animations: 0, willChange: ''});
});

test.beforeEach(async({page}, testInfo) => {
  // * the card drawn flat: the software WebGL here takes a third of a second a frame. The one test of the 3D card has it
  if(!testInfo.tags.includes('@webgl')) await withoutWebGL(page);
  await preparePopupSandbox(page, false, {a11y: true});
});

for(const direction of ['ltr', 'rtl'] as const) {
  test(`the ${direction} card comes out of its source as out of a slot and does not skip its path`, async({page}) => {
    await page.evaluate((direction) => window.popupSandbox.setDirection(direction), direction);
    await openCard(page);
    const samples = await page.locator(CARD).evaluate((card, sourceSelector) => {
      const source = document.querySelector(sourceSelector), label = source.querySelector('[data-wallet-profile-card-label]');
      // * the card's, its slot's and the source's label's: one flight
      const animations = [card, card.parentElement, label].map((element) => element.getAnimations()[0]);
      animations.forEach((animation) => animation.pause());
      const duration = Number(animations[0].effect.getTiming().duration);
      const samples = [0, .25, 1].map((progress) => {
        animations.forEach((animation) => animation.currentTime = duration * progress);
        // * the card itself: its plane leaves room beside it
        const rect = card.firstElementChild.getBoundingClientRect();
        return {
          x: rect.x + rect.width / 2,
          y: rect.y + rect.height / 2,
          bottom: rect.bottom,
          opacity: getComputedStyle(card).opacity,
          slotTop: card.parentElement.getBoundingClientRect().top,
          labelTop: label.getBoundingClientRect().top,
          labelBottom: label.getBoundingClientRect().bottom
        };
      });
      animations.forEach((animation) => animation.currentTime = 0);
      animations.forEach((animation) => animation.play());
      const rect = source.getBoundingClientRect();
      return {samples, source: {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, top: rect.top, bottom: rect.bottom}};
    }, SOURCE);
    const [start, quarter, end] = samples.samples;
    const {source} = samples;
    // * at first all of it is in the slot, the source's middle, above which nothing of it shows
    expect(start.x).toBeCloseTo(source.x, 0);
    expect(start.bottom).toBeLessThanOrEqual(source.y + 1);
    expect(start.slotTop).toBeCloseTo(source.y, 0);
    expect(start.opacity).toBe('1');
    // * a quarter in, it is out below it, and the source's label has lifted out of the source
    expect(quarter.bottom).toBeGreaterThan(source.bottom);
    expect(quarter.slotTop).toBeLessThanOrEqual(source.y + 1);
    expect(quarter.labelBottom).toBeLessThan(source.y);
    // * and once the card is out, the label is out of the source by all its height
    expect(end.labelBottom).toBeCloseTo(start.labelTop, 0);
    const distance = (point: typeof start) => Math.hypot(point.x - end.x, point.y - end.y);
    expect(distance(quarter) / distance(start)).toBeGreaterThan(.5);
    await popupSettled(page, POPUP);
  });
}

test('the backdrop comes over the opening flight and the caption and action as the card settles; all go together', async({page}) => {
  await openCard(page);
  await popupSettled(page, POPUP);
  const viewport = page.viewportSize();
  const backdrop = page.locator(BACKDROP);
  expect(await backdrop.boundingBox()).toEqual({x: 0, y: 0, ...viewport});
  expect(await backdrop.evaluate((backdrop, popup) => !!backdrop.closest(popup) && !backdrop.closest('.popup-container'), POPUP)).toBe(true);
  await closeCard(page);
  await clickSource(page);

  for(const closing of [false, true]) {
    if(closing) await page.keyboard.press('Escape');
    await page.waitForFunction(({POPUP, BACKDROP, CAPTION, closing}) => {
      const popup = document.querySelector(POPUP);
      if(!popup || popup.classList.contains('hiding') !== closing) return false;
      const caption = popup.querySelector(CAPTION);
      const button = popup.querySelector('[role="dialog"] button');
      const targets = [popup.querySelector(BACKDROP), caption, button];
      const fades = popup.getAnimations({subtree: true}).filter((animation) => {
        const effect = animation.effect as KeyframeEffect;
        return targets.includes(effect.target as Element) && effect.getKeyframes().some((frame) => frame.opacity !== undefined);
      });
      if(fades.length !== 3) return false;
      const fading = (target: Element) => {
        const opacity = Number(getComputedStyle(target).opacity);
        return opacity > 0 && opacity < 1;
      };
      const at = (time: number) => fades.forEach((animation) => {
        animation.pause();
        animation.currentTime = time;
      });
      at(90);
      if(closing) return targets.every(fading);
      // * Android: the caption and the button wait for the card to have come out (30% of its flight)
      if(!fading(targets[0]) || targets.slice(1).some((target) => getComputedStyle(target).opacity !== '0')) return false;
      at(300);
      return targets.every(fading);
    }, {POPUP, BACKDROP, CAPTION, closing});
    expect(await page.locator(POPUP).evaluate((popup) => getComputedStyle(popup).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    await page.locator(POPUP).evaluate((popup) => popup.getAnimations({subtree: true}).forEach((animation) => animation.play()));
    if(!closing) await popupSettled(page, POPUP);
  }
  await expect(page.locator(POPUP)).toHaveCount(0);
  await expect(page.locator(SOURCE)).toBeFocused();
});

for(const currency of ['USD', 'EUR']) {
  test(`shows the balance in ${currency} and the shared card address`, async({page}) => {
    await setCurrency(page, currency);
    try {
      await openCard(page);
      await expect(page.locator(CARD)).toContainText(currency === 'EUR' ? '€' : '$');
      const addressColor = await page.locator(CARD).locator('[dir="ltr"]').last().evaluate((address) => getComputedStyle(address).color);
      // * the card's address as iOS writes it: #055ac4 at 80% (WalletCardComponent's giftAddressColor)
      expect(addressColor).toBe('rgba(5, 90, 196, 0.8)');
    } finally {
      // * the wallet's own default
      await setCurrency(page, 'USD');
    }
  });
}

test('blurs the background, closes with Escape and restores the balance button', async({page}) => {
  await openCard(page);
  await popupSettled(page, POPUP);
  expect(await page.locator(BACKDROP).evaluate((backdrop) => getComputedStyle(backdrop).backdropFilter)).toMatch(/blur\((?!0px)/);
  await closeCard(page);
  await expect(page.locator(SOURCE)).toBeVisible();
  await page.locator(SOURCE).press('Enter');
  await expect(page.locator(CARD)).toBeVisible();
  await popupSettled(page, POPUP);
  await page.locator(POPUP).click({position: {x: 5, y: 5}});
  await expect(page.locator(POPUP)).toHaveCount(0);
  await expect(page.locator(SOURCE)).toBeFocused();
});

test('closing, the card sets off back into its source at once, and the popup stays shown until it is in', async({page}) => {
  await openCard(page);
  await popupSettled(page, POPUP);
  // * the way back held as it starts, and the popup's own way out (the card's 340 ms and a frame, on a timer the app has
  // * put in place by now) with it
  await page.evaluate(() => {
    const animate = Element.prototype.animate, setTimeout = window.setTimeout;
    Element.prototype.animate = function(this: Element, ...args: Parameters<Element['animate']>) {
      const animation = animate.apply(this, args);
      if(this.matches('[data-wallet-profile-card]')) animation.pause();
      return animation;
    };
    window.setTimeout = ((callback: () => void, delay?: number, ...args: unknown[]) =>
      setTimeout(callback, delay === 360 ? 60_000 : delay, ...args)) as typeof window.setTimeout;
  });
  await page.keyboard.press('Escape');
  await page.waitForFunction((selector) => document.querySelector(selector)?.getAnimations().length > 0, CARD);
  const flight = await page.locator(CARD).evaluate((card, {POPUP, SOURCE}) => {
    const animation = card.getAnimations()[0];
    const duration = Number(animation.effect.getTiming().duration);
    const [start, quarter, end] = [0, .25, 1].map((progress) => {
      animation.currentTime = duration * progress;
      const rect = card.firstElementChild.getBoundingClientRect();
      return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    });
    const source = document.querySelector(SOURCE).getBoundingClientRect();
    return {
      duration,
      shown: getComputedStyle(document.querySelector(POPUP)).getPropertyValue('--popup-transition-time').trim(),
      start, quarter, end,
      source: {x: source.x + source.width / 2, y: source.y + source.height / 2}
    };
  }, {POPUP, SOURCE});
  expect(flight.duration).toBe(340);
  expect(flight.shown).toBe('340ms');
  // * a quarter of the time in, a good part of the way: the opening's curve played backwards stood still that long
  const distance = (a: typeof flight.start, b: typeof flight.start) => Math.hypot(a.x - b.x, a.y - b.y);
  expect(distance(flight.start, flight.quarter) / distance(flight.start, flight.end)).toBeGreaterThan(.15);
  // * and at the end it is in the source, above its middle
  expect(flight.end.x).toBeCloseTo(flight.source.x, 0);
  expect(flight.end.y).toBeLessThan(flight.source.y);
});

test('an Escape during the opening flight leaves no card and can reopen', async({page}) => {
  await openCard(page);
  await closeCard(page, {focus: false});
  await clickSource(page);
  await page.waitForSelector(`${POPUP}.active`, {state: 'attached'});
  await closeCard(page);
  await expect(page.locator(CARD)).toHaveCount(0);
  await page.locator(SOURCE).press('Enter');
  await expect(page.locator(CARD)).toBeVisible();
});

for(const direction of ['ltr', 'rtl'] as const) for(const level of [0, 1, 2]) {
  test(`fits a narrow ${direction} viewport at animation level ${level}`, async({page}) => {
    await page.setViewportSize({width: 375, height: 667});
    await page.evaluate(async({direction, level}) => {
      window.popupSandbox.setDirection(direction);
      const [{default: liteMode}, {default: applyAnimationLevelClasses}] = await Promise.all([
        window.e2eImport('/src/helpers/liteMode.ts'),
        window.e2eImport('/src/helpers/dom/applyAnimationLevelClasses.ts')
      ]);
      // * the sandbox runs no appImManager to put the level on the body
      liteMode.setAnimationLevel(level);
      applyAnimationLevelClasses(level);
    }, {direction, level});
    await openCard(page);
    const frames = await page.locator(CARD).evaluate((card) => card.getAnimations().flatMap((animation) =>
      (animation.effect as KeyframeEffect).getKeyframes().map((frame) => frame.transform)
    ));
    if(level === 0) expect(frames).toHaveLength(0);
    else if(level === 1) expect(frames.every((transform) => !transform || transform === 'none')).toBe(true);
    else expect(frames.some((transform) => typeof transform === 'string' && transform.includes('rotate'))).toBe(true);
    await popupSettled(page, POPUP);
    await expectPaintedCard(page);
    if(level === 2) await page.screenshot({path: `tmp/wallet-profile-card-${direction}.png`});
    const bounds = await page.locator(CARD).boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(375);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(667);
    await closeCard(page);
  });
}

test('the card is the Money window\'s: the 3D one where there is WebGL2', {tag: '@webgl'}, async({page}) => {
  // * a browser without a WebGL2 context it can use draws the flat card, which the other tests cover
  test.skip(!await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')), 'no WebGL2 here');
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    (window as typeof window & {walletWebGLRequests: number}).walletWebGLRequests = 0;
    HTMLCanvasElement.prototype.getContext = function(this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if(type === 'webgl2') {
        ++(window as typeof window & {walletWebGLRequests: number}).walletWebGLRequests;
      }
      return original.call(this, type, ...args);
    } as typeof original;
  });
  await openCard(page);
  await popupSettled(page, POPUP);
  // * its metal and its gem
  expect(await page.evaluate(() => (window as typeof window & {walletWebGLRequests: number}).walletWebGLRequests)).toBeGreaterThanOrEqual(2);
  await expectPaintedCard(page);
  await expect(page.locator(CARD)).toContainText('1,720');
});

test('the card says whose balance it is, and one\'s own that it is public', async({page}) => {
  for(const [story, caption, action] of [
    ['wallet/profileCard', /^\S+ owns 1,720\.58 Grams on the TON Blockchain\.$/, 'Send Money'],
    ['wallet/profileCardEmpty', /^\S+ doesn't own any Grams yet\.$/, 'Send Money'],
    // * where the viewer has no wallet the public card still shows, and tells how Grams work (Android)
    ['wallet/profileCardNoWallet', /^\S+ owns 1,720\.58 Grams on the TON Blockchain\.$/, 'How It Works'],
    ['wallet/profileCardSelf', /^Your balance is public due toblockchain transparency\.$/, 'Open My Money']
  ] as const) {
    await openCard(page, story);
    await popupSettled(page, POPUP);
    const text = await page.locator(CAPTION).textContent();
    expect(text).toMatch(caption);
    // * a long name breaks rather than overflows
    expect(await page.locator(CAPTION).evaluate((caption) => getComputedStyle(caption).overflowWrap)).toBe('anywhere');
    // * the amount and its unit are not broken apart
    for(const amount of await page.locator(POPUP).locator('bdi').filter({hasText: 'Grams'}).all()) {
      expect(await amount.evaluate((element) => getComputedStyle(element).whiteSpace)).toBe('nowrap');
    }
    const button = actionOf(page, action);
    await expect(button).toBeVisible();
    // * only a send carries the Gram (Android, tdesktop)
    expect(await button.locator('.popup-button-icon').count()).toBe(action === 'Send Money' ? 1 : 0);
    await closeCard(page);
    await page.evaluate(() => window.popupSandbox.closePopups());
  }
});

/** the action in sight and a click there reaching it */
async function expectActionReachable(page: Page, viewport: {width: number, height: number}) {
  const action = actionOf(page);
  const bounds = await action.boundingBox();
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
  expect(await action.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  })).toBe(true);
  return bounds;
}

for(const viewport of [{width: 800, height: 300}, {width: 667, height: 375}]) {
  test(`the action stays in a ${viewport.width}x${viewport.height} window`, async({page}) => {
    await page.setViewportSize(viewport);
    await openCard(page);
    await popupSettled(page, POPUP);
    const bounds = await expectActionReachable(page, viewport);
    const card = await page.locator(CARD).boundingBox();
    expect(card.y).toBeGreaterThanOrEqual(0);
    expect(card.y + card.height).toBeLessThanOrEqual(bounds.y);
  });
}

test('in a window too short for its smallest card, the popup scrolls to the action once the card has landed', async({page}) => {
  const viewport = {width: 800, height: 200};
  await page.setViewportSize(viewport);
  await openCard(page);
  await popupSettled(page, POPUP);
  await expect.poll(() => page.locator(POPUP).evaluate((popup) => getComputedStyle(popup).overflowY)).toBe('auto');
  // * the card keeps a size to read
  expect((await page.locator(CARD).boundingBox()).width).toBeGreaterThanOrEqual(150);
  // * what the popup focused as it opened is in sight once it can scroll: a control, not the dialog itself, which has
  // * the focus while its button is not shown yet
  expect(await page.locator(POPUP).evaluate((popup) => {
    const focused = document.activeElement;
    if(!popup.contains(focused) || focused.classList.contains('popup-container')) return true;
    const rect = focused.getBoundingClientRect();
    // * to the edge: a fraction of a pixel past it is the layout's rounding
    return rect.top >= -1 && rect.bottom <= innerHeight + 1;
  })).toBe(true);
  await page.locator(POPUP).evaluate((popup) => popup.scrollTop = popup.scrollHeight);
  await expectActionReachable(page, viewport);
  // * closing, it stays scrolled where it is: the card flies back from where it was seen
  const scrolled = await page.locator(POPUP).evaluate((popup) => popup.scrollTop);
  expect(scrolled).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  expect(await page.locator(POPUP).evaluate((popup) => popup.scrollTop)).toBe(scrolled);
  await expect(page.locator(POPUP)).toHaveCount(0);
  await expect(page.locator(SOURCE)).toBeFocused();
});

test('a late rate is the one of the card\'s currency, whatever another tab picks meanwhile', async({page}) => {
  await setCurrency(page, 'EUR');
  // * the currency changes in another tab while the card waits for its rate
  await page.evaluate(async() => {
    const {writeWalletCurrency} = await window.e2eImport('/src/components/wallet/fiat.ts');
    window.addEventListener('wallet-profile-card-test', () => writeWalletCurrency('GBP'), {once: true});
  });
  try {
    expect(await openStory(page, 'wallet/profileCard')).toBeNull();
    await page.evaluate(() => window.dispatchEvent(new Event('wallet-profile-card-test')));
    // * the story is open once the card is asked for: it shows when its fonts are in
    await expect(page.locator(POPUP)).toBeVisible();
    await popupSettled(page, POPUP);
    // * 1,720.58 Grams at the sandbox's euro rate (1.87), as euros write it, not at its pound rate (1.61)
    await expect(page.locator(CARD)).toContainText(/3\D?217\D48/);
    await expect(page.locator(CARD)).not.toContainText(/2\D?770\D/);
  } finally {
    await setCurrency(page, 'USD');
  }
});
