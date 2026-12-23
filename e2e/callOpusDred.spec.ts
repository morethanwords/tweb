import {test, expect} from '@playwright/test';

// The peer connections need a non-loopback network interface to gather ICE candidates, even on the same machine.
test.use({launchOptions: {args: ['--autoplay-policy=no-user-gesture-required']}});

test.beforeEach(async({page}) => {
  await page.goto('/e2e/fixtures/callOpusDred.html');
  await page.waitForFunction(() => !!window.callOpusDred);
});

test.afterEach(async({page}) => {
  await page.evaluate(() => window.callOpusDred.stop());
});

test('sends DRED in iOS\'s 60 ms packets at about 40 kbit/s', async({page}) => {
  await page.evaluate(() => window.callOpusDred.start({period: 0, burst: 0, receive: true}));
  await page.waitForTimeout(8000);
  const {send, receive, outbound} = await page.evaluate(() => window.callOpusDred.state());

  expect(send.errors).toBe(0);
  expect(send.send.packets).toBeGreaterThan(8000 / 60 * 0.7);
  expect(send.send.passedThrough).toBe(0);
  expect(outbound.packetsSent).toBeLessThan(8000 / 60 * 1.4);
  // Silent packets carry no DRED, so the minimum depends on how much of the fixture is voiced.
  expect(receive.report.receive.dredPackets / receive.report.receive.packets).toBeGreaterThan(0.5);
  expect(receive.report.receive.gaps).toBe(0);
  expect(receive.report.receive.restarts).toBe(0);
  expect(send.send.bytesOut * 8 / (send.send.packets * 60)).toBeLessThan(42);
});

test('rebuilds what the network lost and the browser plays it', async({page}) => {
  await page.evaluate(() => window.callOpusDred.start({period: 23, burst: 2, receive: true}));
  await page.waitForTimeout(12000);
  const {receive, inbound} = await page.evaluate(() => window.callOpusDred.state());
  const stats = receive.report.receive;

  expect(receive.report.errors).toBe(0);
  expect(receive.lostPackets).toBeGreaterThan(10);
  expect(stats.gaps).toBeGreaterThan(5);
  expect(stats.rebuiltMs).toBeGreaterThan(stats.lostMs * 0.4);
  expect(stats.transcodedPackets).toBeGreaterThan(0);
  expect(stats.maxOwedMs).toBeLessThan(500);
  const concealed = inbound.concealedSamples / inbound.totalSamplesReceived;
  const lost = receive.lostPackets / (receive.lostPackets + receive.deliveredPackets);
  expect(concealed).toBeLessThan(lost * 1.5 + 0.02);
});
