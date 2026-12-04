import type {CDPSession, Page} from '@playwright/test';

// * what the MTProto worker's URL has, of the site's workers
export const MTPROTO_WORKER = 'index.worker';

// * the site's MTProto workers: a SharedWorker is one per URL, and a tab's query string goes into its worker's
export const mtprotoWorkers = async(cdp: CDPSession) => {
  const {targetInfos} = await cdp.send('Target.getTargets');
  return targetInfos.filter((target) => target.type === 'shared_worker' && target.url.includes(MTPROTO_WORKER));
};

// * the names the site's pages and workers meet by, as the client has them: its broadcast channel, the passcode's
// * Web Lock. From a page of the client
export const siteNames = (page: Page) => page.evaluate(async() => {
  const {PASSCODE_CHANGE_LOCK, unversionedMainBroadcastChannelName} = await (window as any).e2eImport('/src/config/broadcastChannel.ts');
  return {passcodeLock: PASSCODE_CHANGE_LOCK as string, channel: unversionedMainBroadcastChannelName as string};
});

// * every tab of the site is told to start again, as a passcode lock tells it - or, `olderThan` this build, the tabs of
// * older builds only. From a page of the client
export const broadcastReload = (page: Page, olderThan?: 'this build') => page.evaluate(async(olderThan) => {
  const {default: App} = await (window as any).e2eImport('/src/config/app.ts');
  const {unversionedMainBroadcastChannelName} = await (window as any).e2eImport('/src/config/broadcastChannel.ts');
  const {createBroadcastChannelWrapper} = await (window as any).e2eImport('/src/lib/broadcastChannelWrapper.ts');
  const channel = createBroadcastChannelWrapper(unversionedMainBroadcastChannelName);
  channel.emit('reload', {dropFlags: [], ...(olderThan ? {olderThan: App.build} : {})});
  channel.close();
}, olderThan);
