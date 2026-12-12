import {test, expect, type Page} from '@playwright/test';
import type {StateSettings} from '../src/config/state';
import {onTwoWorkers, readCommonStore, WITHOUT_TELEGRAM} from './siteWorkers.helpers';

test.use(WITHOUT_TELEGRAM);

type Stickers = StateSettings['stickers'];

const storedStickers = async(page: Page): Promise<Stickers> => (await readCommonStore(page, 'settings'))?.stickers;

const changeSticker = async<K extends keyof Stickers>(page: Page, key: K, value: Stickers[K]) => {
  await page.evaluate(async({key, value}) => {
    const {setAppSettings} = await (window as any).e2eImport('/src/stores/appSettings.ts');
    await setAppSettings('stickers', key, value);
  }, {key, value});
  await expect.poll(async() => (await storedStickers(page))?.[key]).toEqual(value);
};

const shownSticker = (page: Page, key: keyof Stickers) => page.evaluate(async(key) => {
  const {appSettings} = await (window as any).e2eImport('/src/stores/appSettings.ts');
  return appSettings.stickers[key];
}, key);

const workerHasState = (page: Page) => page.evaluate(async() => {
  const {default: rootScope} = await (window as any).e2eImport('/src/lib/rootScope.ts');
  await rootScope.managers.appStateManager.getState();
});

const firstStarted = async([first]: Page[]) => {
  await workerHasState(first);
  await expect.poll(() => storedStickers(first), {timeout: 10_000}).toEqual(expect.objectContaining({loop: true, suggest: 'all'}));
};

const holdState = (page: Page) => page.addInitScript(() => {
  const post = MessagePort.prototype.postMessage;
  const held: Array<() => void> = [];
  let isLet = false;
  const isState = (task: any) => task?.type === 'invoke' && task.payload?.type === 'state';
  MessagePort.prototype.postMessage = function(this: MessagePort, data: any, transfer?: any) {
    const tasks: any[] = data?.type === 'batch' ? data.payload : [data];
    if(isLet || !tasks.some(isState)) {
      return post.call(this, data, transfer);
    }

    const states = tasks.filter(isState);
    held.push(() => states.forEach((task) => post.call(this, task)));
    const rest = tasks.filter((task) => !isState(task));
    if(rest.length) {
      post.call(this, data?.type === 'batch' ? {...data, payload: rest} : rest[0], transfer);
    }
  };

  (window as any).e2eLetState = () => {
    isLet = true;
    held.splice(0).forEach((send) => send());
  };
  Object.defineProperty(window, 'e2eStateHeld', {get: () => held.length > 0});
});

test('a setting changed in a tab of one MTProto worker stays when another is changed in a tab of another, and both show both', async({browser, context}) => {
  test.setTimeout(120_000);
  await onTwoWorkers({browser, context}, async(tabs) => {
    await workerHasState(tabs[1]);

    await changeSticker(tabs[0], 'loop', false);
    await expect.poll(() => shownSticker(tabs[1], 'loop'), {message: 'the other worker\'s tab shows it'}).toBe(false);

    await changeSticker(tabs[1], 'suggest', 'none');
    expect(await storedStickers(tabs[0]), 'both are kept').toEqual(expect.objectContaining({loop: false, suggest: 'none'}));
    await expect.poll(() => shownSticker(tabs[0], 'suggest'), {message: 'the first worker\'s tab shows it'}).toBe('none');
  }, firstStarted);
});

test('a MTProto worker that starts as a setting is changed in a tab of another one keeps it', async({browser, context}) => {
  test.setTimeout(120_000);
  await onTwoWorkers({browser, context}, async(tabs) => {
    await expect.poll(() => tabs[1].evaluate(() => (window as any).e2eStateHeld), {timeout: 30_000}).toBe(true);
    await changeSticker(tabs[0], 'loop', false);

    await tabs[1].evaluate(() => (window as any).e2eLetState());
    await workerHasState(tabs[1]);
    await changeSticker(tabs[1], 'suggest', 'none');

    expect(await storedStickers(tabs[0]), 'both are kept').toEqual(expect.objectContaining({loop: false, suggest: 'none'}));
    await expect.poll(() => shownSticker(tabs[1], 'loop'), {message: 'its tab shows it'}).toBe(false);
  }, async(tabs) => {
    await firstStarted(tabs);
    await holdState(tabs[1]);
  });
});
