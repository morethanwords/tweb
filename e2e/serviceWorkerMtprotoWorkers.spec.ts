import {test, expect, type BrowserContext, type Page} from '@playwright/test';
import {getFileURL} from '../src/helpers/fileName';
import {mtprotoWorkers, onTwoWorkers, openClient, SECOND_WORKER_FLAG, workerAnswers, WITHOUT_TELEGRAM} from './siteWorkers.helpers';

test.use(WITHOUT_TELEGRAM);
test.describe.configure({timeout: 150_000});

const underServiceWorker = (page: Page) => page.waitForFunction(() => !!navigator.serviceWorker.controller, null, {timeout: 30_000});

const countsTabs = (context: BrowserContext, count: number) => expect.poll(async() => {
  const sizes = await Promise.all(context.serviceWorkers().map((worker) => worker.evaluate(() => (self as any).connectedWindows.size).catch(() => 0)));
  return Math.max(0, ...sizes);
}, {timeout: 30_000}).toBe(count);

const VIDEO_URL = getFileURL('hls', {dcId: 2, location: {_: 'inputDocumentFileLocation', id: '1', access_hash: '1', file_reference: [], thumb_size: ''}});
const expectVideoAnswered = async(page: Page, message: string) => {
  const status = await page.evaluate(async(url) => {
    const {default: withTimeout} = await (window as any).e2eImport('/src/helpers/schedulers/withTimeout.ts');
    return withTimeout(fetch(url).then((response) => response.status, () => 'failed'), 10e3, 'no answer');
  }, VIDEO_URL);
  // The service worker returns 500 when MTProto reports a missing playlist. A dead port never answers.
  expect(status, message).toBe(500);
};

const expectVideosPlay = async(page: Page, message: string) => {
  await expectVideoAnswered(page, message);
  await expectVideoAnswered(page, message);
};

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

      await expect.poll(async() => (await mtprotoWorkers(cdp)).some((target) => target.targetId === firstWorker.targetId), {timeout: 30_000}).toBe(false);

      await expectVideosPlay(tabs[1], 'the other worker\'s tab');
      if(goes === 'started again') {
        await expectVideosPlay(tabs[0], 'the tab started again');
      }
    }, firstHasThePort);
  });
}

test('a video of a tab plays once the tab the service worker streamed through is closed, with a worker for each tab', async({context}) => {
  const tabs = [await context.newPage(), await context.newPage()];
  await openClient(tabs[0], '/?noSharedWorker=1');
  await firstHasThePort(tabs);
  await openClient(tabs[1], '/?noSharedWorker=1');
  await underServiceWorker(tabs[1]);
  await countsTabs(context, 2);

  await tabs[0].close();
  await expectVideosPlay(tabs[1], 'the other tab');
});
