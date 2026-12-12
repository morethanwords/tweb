import {writeFileSync} from 'fs';
import {expect, test as base} from '@playwright/test';
import {openChatList} from './chatList.helpers';
import {BarePage, describeCheckpoint, formatMB, MemoryCheckpoint, MemoryProbe, pickPeers, playRound} from './memory.helpers';

/*
 * A long session must not leave the tab bigger each time it repeats: a leak is what keeps growing from one identical
 * round to the next (the first round fills the caches and is the baseline), and idle lottie workers must give their
 * heaps back. The page is one no DevTools client watches the network of (BarePage): Playwright's own page would be
 * charged for the inspector's copies of every image.
 *
 * Needs a signed-in account on a static preview: every round has to run in one document, and a preview that rebuilds
 * on whoever shares the checkout's edits reloads the page. It also measures the bundle users run (the dev modules add
 * ~13k DOM nodes a round):
 *
 *   bash scripts/start-preview.sh --detach --static --id memory    # prints the URL, say http://localhost:9001
 *   PLAYWRIGHT_BASE_URL=http://localhost:9001 pnpm test:memory:app
 *
 * Knobs: MEMORY_ROUNDS (3), MEMORY_CHATS (5), MEMORY_IDLE=0 to skip the idle wait. The checkpoints are attached to the result as memory.json.
 */

const ROUNDS = +(process.env.MEMORY_ROUNDS || 3);
const CHATS = +(process.env.MEMORY_CHATS || 5);
const IDLE = process.env.MEMORY_IDLE !== '0';
// Lottie workers need two minutes without drawing before they can release their heaps.
const IDLE_WAIT = 2 * 60_000 + 40_000;
const MB = 1024 * 1024;

const allowed = (base: number, floor: number, share: number) => Math.max(floor, base * share);

const test = base.extend<{barePage: BarePage}>({
  barePage: async({browser, baseURL, viewport, userAgent}, use) => {
    const page = await BarePage.open(browser, {baseURL, viewport, userAgent});
    await use(page);
    await page.close();
  }
});

test.describe('memory over a long session', () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');

  // Use a desktop viewport so the profile sidebar opens beside the conversation during the measured round.
  test.use({viewport: {width: 1280, height: 800}});

  test('does not grow from one identical round to the next, and idle animations give their memory back', async({barePage: page, browser}, testInfo) => {
    expect(ROUNDS, 'MEMORY_ROUNDS must be at least 2').toBeGreaterThanOrEqual(2);
    test.setTimeout((6 + 2 * ROUNDS + (IDLE ? 3 : 0)) * 60_000);

    // The real SharedWorkers are a large part of what the tab costs. On a preview that is not --static, ?static=1 still
    // gets the built bundle and autoreload=0 keeps it from reloading.
    await openChatList(page, {query: '?static=1&autoreload=0', minRows: CHATS});
    const probe = await MemoryProbe.attach(browser, page);
    const peers = await pickPeers(page, CHATS);
    // Every round must run in the same document: a reload would pass on freshly reset heaps. The document's own start
    // tells it; a navigation event would not, since the app changes the hash all the time.
    const timeOrigin = await page.evaluate(() => performance.timeOrigin);
    const reloaded = () => page.evaluate(() => performance.timeOrigin).then((origin) => origin !== timeOrigin, () => true);
    const reloadError = 'the page reloaded under the run - run it against a preview that does not rebuild: start-preview.sh --static';
    expect(peers.length, 'no conversations to go through').toBeGreaterThan(0);

    const checkpoints: MemoryCheckpoint[] = [];
    const measure = async(label: string) => {
      if(await reloaded()) {
        throw new Error(reloadError);
      }

      const checkpoint = await probe.checkpoint(label);
      checkpoints.push(checkpoint);
      console.log(describeCheckpoint(checkpoint));
      return checkpoint;
    };

    try {
      await measure('start');
      for(let round = 0; round <= ROUNDS; ++round) {
        await playRound(page, peers);
        await measure(`round ${round}`);
      }

      if(IDLE) {
        await page.waitForTimeout(IDLE_WAIT);
        await measure('idle');
      }
    } catch(err) {
      if(await reloaded()) {
        throw new Error(reloadError + ' (' + (err as Error).message + ')');
      }

      throw err;
    } finally {
      const path = testInfo.outputPath('memory.json');
      writeFileSync(path, JSON.stringify(checkpoints, null, 1));
      await testInfo.attach('memory.json', {path, contentType: 'application/json'});
    }

    const first = checkpoints.find((checkpoint) => checkpoint.label === 'round 1');
    const last = checkpoints.find((checkpoint) => checkpoint.label === `round ${ROUNDS}`);
    const growth = (read: (checkpoint: MemoryCheckpoint) => number) => read(last) - read(first);

    for(const kind of Object.keys(first.heaps)) {
      const base = first.heaps[kind] || 0;
      expect.soft(
        growth((checkpoint) => checkpoint.heaps[kind] || 0),
        `${kind} JS heap grew from round 1 to round ${ROUNDS} (${formatMB(base)} MB at round 1)`
      ).toBeLessThanOrEqual(allowed(base, 8 * MB, 0.1));
    }

    expect.soft(growth((checkpoint) => checkpoint.dom.nodes), 'DOM nodes kept growing')
    .toBeLessThanOrEqual(allowed(first.dom.nodes, 500, 0.1));
    expect.soft(growth((checkpoint) => checkpoint.dom.jsEventListeners), 'event listeners kept growing')
    .toBeLessThanOrEqual(allowed(first.dom.jsEventListeners, 200, 0.1));

    expect.soft(!!(first.process && last.process), `a memory-infra dump of the renderer at round 1 and round ${ROUNDS}`).toBe(true);
    // The renderer measured is the app's alone: an inspector watching the page's network would keep a copy of every image it let go.
    expect.soft(checkpoints.filter((checkpoint) => checkpoint.process?.inspectorRecords).map(({label}) => label),
      'checkpoints at which the inspector kept records of the page\'s requests').toEqual([]);

    if(first.process && last.process) {
      // Slack, since messages arrive meanwhile and the software raster's cache of decoded images (`cc`) grows a round's worth
      // every round (old decodes stay unlocked until Chromium discards them) - but it is discardable shared memory,
      // which the private footprint leaves out.
      expect.soft(growth((checkpoint) => checkpoint.process.footprint), 'the renderer\'s footprint kept growing')
      .toBeLessThanOrEqual(allowed(first.process.footprint, 40 * MB, 0.15));
    }

    for(const metric of ['animationItemsDetached', 'lottiePlayersDetached', 'customEmojiRenderersDetached', 'scrollablesRefs', 'avatarsTrackedRefs']) {
      expect.soft(growth((checkpoint) => checkpoint.metrics[metric] || 0), `${metric} kept growing`)
      .toBeLessThanOrEqual(10);
    }

    if(IDLE) {
      const idle = checkpoints[checkpoints.length - 1];
      for(const key of Object.keys(last.metrics).filter((key) => /^lottie_\d+\.wasmHeapBytes$/.test(key))) {
        expect.soft(Number.isFinite(idle.metrics[key]), `${key} after idling: no reading`).toBe(true);
        expect.soft(idle.metrics[key], `${key} after idling`).toBeLessThanOrEqual(48 * MB);
      }
    }
  });
});
