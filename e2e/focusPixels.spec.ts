import {expect} from '@playwright/test';
import {cpus} from 'node:os';
import {createSweepRecorder} from './focusPixels.helpers';
import {closeStory, openStory, preparePopupSandbox, takeStoryPart} from './popupSandbox.helpers';
import {test} from './workerContext';

// The sweep is split into parts that run in parallel: in one piece it took a quarter of an hour. One part per
// worker but one (the sign-in sweep takes that one), so everything goes in a single wave.
const PARTS = Number(process.env.FOCUS_STORY_PARTS) ||
  Math.max(1, (Number(process.env.FOCUS_WORKERS) || Math.floor(cpus().length * 0.75)) - 1);

for(let part = 0; part < PARTS; ++part) test(`every control on a sandbox surface shows visible keyboard focus (part ${part + 1}/${PARTS})`, async({page}, testInfo) => {
  test.setTimeout(5 * 60_000);
  await preparePopupSandbox(page, false, {a11y: true});

  const stories = await page.evaluate(() => window.popupSandbox.list());
  const requested = process.env.FOCUS_STORIES?.split(',').filter(Boolean);
  const subset = takeStoryPart(requested ? stories.filter(({id}) => requested.includes(id)) : stories, part, PARTS);
  test.skip(!subset.length, 'none of FOCUS_STORIES falls in this part');
  test.setTimeout(Math.max(5 * 60_000, subset.length * 3_000));

  const run = createSweepRecorder(page, testInfo, 'pixel-progress.json');
  let completed = 0;

  // A story can take the page down (a renderer crash, a navigating popup): check the page before each one and stand it back up.
  const sandboxAlive = () => page.evaluate(() => typeof window.popupSandbox !== 'undefined')
  .catch(() => false);

  // A surface that is not a popup (the sign-in cards, the in-app browser) gives no signal, and a sign-in card moves
  // the focus into its field a moment after it shows, off the control being photographed: those keep the 400ms.
  const shown = async(surface: string, isPopup: boolean) => {
    await page.locator(surface).last().waitFor({state: 'visible', timeout: 10_000});
    if(!isPopup) await page.waitForTimeout(400);
  };

  for(const story of subset) {
    if(!(await sandboxAlive())) {
      await run.note(`the page went down before ${story.id} — sandbox restarted`);
      await preparePopupSandbox(page, false, {a11y: true});
    }
    if(await openStory(page, story.id)) continue;

    const surface = story.surface || '.popup.active';
    try {
      await shown(surface, !story.surface);
    } catch{
      continue;
    }

    // A surface that walked nothing is usually leftover state of the story before it (the auth cards share one
    // #auth-pages container): reload and retry once, so a zero walk is never recorded as clean.
    if(!(await run.sweep(story.id, surface))) {
      await preparePopupSandbox(page, false, {a11y: true});
      if(!(await openStory(page, story.id))) {
        await shown(surface, !story.surface).catch(() => {});
        await run.sweep(story.id, surface);
      }
    }

    await closeStory(page, story, {leaveHiding: true}).catch(() => false);
    await run.save({completed: ++completed, total: subset.length});
  }

  await testInfo.attach('focus-pixels.json', {
    body: JSON.stringify({surfaces: subset.length, totalStops: run.total(),
      walked: run.walked, findings: run.findings}, null, 2),
    contentType: 'application/json'
  });

  expect(run.total(), 'the sweep walked no controls at all').toBeGreaterThan(subset.length);
  expect(run.findings, run.summary()).toEqual([]);
});
