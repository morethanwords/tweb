import {test, expect} from '@playwright/test';
import {mtprotoWorkers, openClient, WITHOUT_TELEGRAM, withTargets} from './siteWorkers.helpers';

test.use(WITHOUT_TELEGRAM);

// in the MTProto worker: calls enough to reach every member of the pool, and how many members it has
const ASK_POOL = `(async() => {
  const calls = Array.from({length: 6}, () => cryptoMessagePort.invokeCrypto('aes-encrypt', new Uint8Array(16), new Uint8Array(32), new Uint8Array(32)));
  const answered = await Promise.race([Promise.all(calls).then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 5000))]);
  return {answered, members: cryptoMessagePort.sendPorts.length};
})()`;

test('the crypto pool goes on answering after the tab it grew with is closed, and makes a member that is gone anew', async({browser, context}) => {
  test.setTimeout(180_000);
  await withTargets(browser, async(cdp, link) => {
    const first = await context.newPage();
    await openClient(first, '/');
    const [{targetId}] = await mtprotoWorkers(cdp);
    const inWorker = async(expression: string) => {
      const {result, exceptionDetails} = await link.send(targetId, 'Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
      expect(exceptionDetails, expression).toBeUndefined();
      return result.value;
    };
    const cryptoWorkers = async() => {
      const {targetInfos} = await cdp.send('Target.getTargets');
      return targetInfos.filter((target) => target.type === 'shared_worker' && target.targetId !== targetId);
    };

    const members = () => inWorker('cryptoMessagePort.sendPorts.length');
    test.skip(await first.evaluate(() => navigator.hardwareConcurrency < 2), 'a pool of one member does not grow');
    // asked for before the first member is there, the pool would be asked to have that one only
    await expect.poll(members, {timeout: 20_000}).toBe(1);
    await inWorker('cryptoMessagePort.onBusy()');
    await expect.poll(members, {timeout: 20_000}).toBe(2);
    const grown = (await cryptoWorkers()).find((target) => target.url.startsWith('blob:'))!.targetId;

    const later = await context.newPage();
    await openClient(later, '/');
    expect(await mtprotoWorkers(cdp), 'both tabs are on one worker').toHaveLength(1);
    // the tab that came later is told of the second member once its port to the first one is handed over
    await expect.poll(() => later.evaluate(() => (window as any).cryptoMessagePort.sendPorts.length), {timeout: 20_000}).toBe(2);
    await first.close();
    await later.waitForTimeout(3000);
    expect((await cryptoWorkers()).map((target) => target.targetId), 'the member the first tab made lives on with the other tab').toContain(grown);
    expect(await inWorker(ASK_POOL)).toEqual({answered: true, members: 2});

    // a member goes with the worker alive: the browser lets go of the lock it told, its port is dropped, and the tab
    // that stays connects to it again, which makes it anew - the first member as well
    const first0 = (await cryptoWorkers()).find((target) => target.targetId !== grown)!.targetId;
    for(const gone of [grown, first0]) {
      await cdp.send('Target.closeTarget', {targetId: gone});
      await expect.poll(async() => {
        const targets = (await cryptoWorkers()).map((target) => target.targetId);
        return !targets.includes(gone) && targets.length === 2 && await members();
      }, {timeout: 20_000}).toBe(2);
      expect(await inWorker(ASK_POOL)).toEqual({answered: true, members: 2});
    }
  });
});
