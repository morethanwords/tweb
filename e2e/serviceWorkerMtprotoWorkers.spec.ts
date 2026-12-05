import {test, expect, type BrowserContext, type Page} from '@playwright/test';
import {getFileURL} from '../src/helpers/fileName';
import {mtprotoWorkers, onTwoWorkers, openClient, SECOND_WORKER_FLAG, workerAnswers, WITHOUT_TELEGRAM} from './siteWorkers.helpers';

// The service worker streams every video through one port of its own to an MTProto worker, handed over by the first tab
// it counts as connected. The site may run more than one MTProto worker - a SharedWorker is one per URL, and a tab's query
// string goes into its worker's; with no SharedWorker each tab has one of its own. When the one the port went to goes -
// its tabs closed, or started again - while a tab of another one stays, the service worker hands that tab a new port, and
// its videos go on playing.

test.use(WITHOUT_TELEGRAM);
test.describe.configure({timeout: 150_000});

// * the page is the service worker's: what it asks for goes through it
const underServiceWorker = (page: Page) => page.waitForFunction(() => !!navigator.serviceWorker.controller, null, {timeout: 30_000});

// * the tab that stays is one the service worker counts as connected before the other goes: a tab it does not count yet
// * gets the port anyway, once none is left
const countsTabs = (context: BrowserContext, count: number) => expect.poll(async() => {
  const sizes = await Promise.all(context.serviceWorkers().map((worker) => worker.evaluate(() => (self as any).connectedWindows.size).catch(() => 0)));
  return Math.max(0, ...sizes);
}, {timeout: 30_000}).toBe(count);

// * what a video asks the service worker for first (an HLS video's playlist), of a document the MTProto worker does not
// * have: the MTProto worker answers at once that it has none, and the service worker says so (500). A port that leads
// * to no worker is never answered
const VIDEO_URL = getFileURL('hls', {dcId: 2, location: {_: 'inputDocumentFileLocation', id: '1', access_hash: '1', file_reference: [], thumb_size: ''}});
const expectVideoAnswered = async(page: Page, message: string) => {
  const status = await page.evaluate(async(url) => {
    const {default: withTimeout} = await (window as any).e2eImport('/src/helpers/schedulers/withTimeout.ts');
    return withTimeout(fetch(url).then((response) => response.status, () => 'failed'), 10e3, 'no answer');
  }, VIDEO_URL);
  expect(status, message).toBe(500);
};

// * twice: what was asked of the worker that went fails as the port goes, and what comes after it is asked of the next one
const expectVideosPlay = async(page: Page, message: string) => {
  await expectVideoAnswered(page, message);
  await expectVideoAnswered(page, message);
};

// * the first tab's worker has the port before the second tab opens: the only one there
const firstHasThePort = async([first]: Page[]) => {
  await underServiceWorker(first);
  await expectVideoAnswered(first, 'the port leads to the first tab\'s worker');
};

for(const goes of ['closed', 'started again'] as const) {
  test(`a video of a tab on another MTProto worker plays once the worker the service worker streamed through is ${goes}`, async({browser, context}) => {
    await onTwoWorkers({browser, context}, async(tabs, cdp) => {
      await underServiceWorker(tabs[1]);
      await countsTabs(context, 2);
      const firstWorker = (await mtprotoWorkers(cdp)).find((target) => !target.url.includes(SECOND_WORKER_FLAG));

      if(goes === 'closed') {
        await tabs[0].close();
      } else {
        await tabs[0].reload();
        expect(await workerAnswers(tabs[0])).toBe(true);
        await underServiceWorker(tabs[0]);
      }

      // * the first tab's worker has gone with its page
      await expect.poll(async() => (await mtprotoWorkers(cdp)).some((target) => target.targetId === firstWorker.targetId), {timeout: 30_000}).toBe(false);

      await expectVideosPlay(tabs[1], 'the other worker\'s tab');
      if(goes === 'started again') {
        await expectVideosPlay(tabs[0], 'the tab started again');
      }
    }, firstHasThePort);
  });
}

test('a video of a tab plays once the tab the service worker streamed through is closed, with a worker for each tab', async({context}) => {
  // * as where there is no SharedWorker (Chrome for Android): each tab's worker goes with it
  const tabs = [await context.newPage(), await context.newPage()];
  await openClient(tabs[0], '/?noSharedWorker=1');
  await firstHasThePort(tabs);
  await openClient(tabs[1], '/?noSharedWorker=1');
  await underServiceWorker(tabs[1]);
  await countsTabs(context, 2);

  await tabs[0].close();
  await expectVideosPlay(tabs[1], 'the other tab');
});
