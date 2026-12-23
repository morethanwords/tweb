import {createAxeBuilder, expectNoA11yViolations, setIncreasedContrast, settleForMeasurement} from './accessibility.helpers';
import {Page, expect} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox, takeStoryPart} from './popupSandbox.helpers';
import {writeFile} from 'node:fs/promises';

async function waitForAuthScreen(page: Page) {
  const authPages = page.locator('#auth-pages');
  await authPages.waitFor({state: 'attached'});
  await expect(authPages).toHaveCSS('opacity', '1');
  await expect(authPages.getByRole('heading', {level: 1})).toBeVisible();
}

// These two boot the real client, whose state lives in IndexedDB: a context of their own.
test.describe(() => {
  test.use({freshContext: true});

  test('public app screen has no automatically detectable accessibility violations with increased contrast', async({page}) => {
    await page.goto('/?a11y=1');
    await waitForAuthScreen(page);
    await setIncreasedContrast(page, true);
    await expectNoA11yViolations(page);
  });

  test('phone login screen has a page heading and no automatically detectable accessibility violations with increased contrast', async({page}) => {
    await page.goto('/?a11y=1');
    await waitForAuthScreen(page);

    await page.getByRole('button', {name: /log in by phone number/i}).click();
    await setIncreasedContrast(page, true);
    await expect(page.getByRole('heading', {level: 1, name: 'Sign in to Telegram'})).toBeVisible();
    await expect(page.getByRole('textbox', {name: 'Phone Number'})).toBeVisible();

    await expectNoA11yViolations(page);
  });
});

const ALL_THEMES = ['day', 'night', 'light', 'tinted'];
const THEMES = process.env.A11Y_THEMES?.split(',').filter(Boolean) ||
  (process.env.A11Y_ALL_THEMES || process.env.CI ? ALL_THEMES : ALL_THEMES.slice(0, 1));
const PARTS = Number(process.env.A11Y_STORY_PARTS) || 8;

for(const theme of THEMES) for(let part = 0; part < PARTS; ++part) test(`popup stories expose named dialogs and accessible controls (${theme}, increased contrast, part ${part + 1}/${PARTS})`, async({page}, testInfo) => {
  test.setTimeout(5 * 60_000);
  await preparePopupSandbox(page, true, {a11y: true});
  await setIncreasedContrast(page, true);
  await page.getByRole('combobox', {name: 'Theme', exact: true}).selectOption(theme);
  const allStories = await page.evaluate(() => window.popupSandbox.list());
  const requestedStories = process.env.A11Y_STORIES?.split(',').filter(Boolean);
  const wantedStories = requestedStories ? allStories.filter(({id}) => requestedStories.includes(id)) : allStories;
  if(requestedStories) expect(wantedStories.map(({id}) => id).sort()).toEqual([...new Set(requestedStories)].sort());
  const stories = takeStoryPart(wantedStories, part, PARTS);
  const failures: object[] = [];
  let completed = 0;
  for(const story of stories) {
    const error = await openStory(page, story.id);
    if(error) {
      failures.push({story: story.id, error});
    } else {
      const surface = story.surface || '.popup.active';
      await page.locator(surface).last().waitFor({state: 'visible', timeout: 10_000});
      await settleForMeasurement(page, surface);
      const builder = await createAxeBuilder(page, surface);
      // Call panels sit on a gradient painted into a <canvas>, which axe cannot read: it measures against the popup's light surface.
      if(story.id.startsWith('call/')) builder.disableRules(['color-contrast']);
      let {violations} = await builder.analyze();
      // A popup can still be fading in under parallel load: a failed scan is repeated once, only what fails again is reported.
      if(violations.length) {
        await settleForMeasurement(page, surface);
        ({violations} = await builder.analyze());
      }
      if(violations.length) {
        failures.push({story: story.id, violations: violations.map(({id, nodes}) => ({
          id,
          nodes: nodes.map(({target, html, failureSummary}) => ({target, html, failureSummary}))
        }))});
      }
    }
    await page.evaluate(() => window.popupSandbox.closePopups());
    // A closed popup leaves the DOM 250ms later, and the next story must not open before that.
    if(story.surface) {
      await page.waitForTimeout(400);
    } else {
      await page.waitForFunction(() => !document.querySelector('.popup'), null, {polling: 50, timeout: 5_000})
      .catch(() => failures.push({story: story.id, error: 'the popup was still in the DOM 5s after closing'}));
    }
    await writeFile(testInfo.outputPath('progress.json'), JSON.stringify({completed: ++completed, total: stories.length, last: story.id, failures}, null, 2));
  }
  await testInfo.attach('popup-accessibility.json', {body: JSON.stringify({stories: stories.length, failures}, null, 2), contentType: 'application/json'});
  expect(failures.length, JSON.stringify(failures.map((failure: any) => ({story: failure.story, rules: failure.violations?.map((violation: any) => violation.id), error: failure.error})))).toBe(0);
});
