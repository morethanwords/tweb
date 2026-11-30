import {test, expect} from '@playwright/test';

// Opus DRED (src/lib/calls/opusDred) on a call in a real browser: the sender
// re-encodes the browser's packets with DRED, the receiver rebuilds the
// packets the network lost from the DRED of the next one and plays them late
// in the packets that follow, which the browser's own decoder takes. The
// fixture's microphone loops generated syllables between stretches of silence.
//
// Its two peer connections reach each other over the machine's network
// interfaces: a sandbox with loopback alone gets them no candidates.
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

  // Every packet re-encoded once the worker has its setup (the first ones go
  // as the browser made them), at 60 ms: 20 ms packets would be three times as many.
  expect(send.errors).toBe(0);
  expect(send.send.packets).toBeGreaterThan(8000 / 60 * 0.7);
  expect(send.send.passedThrough).toBe(0);
  expect(outbound.packetsSent).toBeLessThan(8000 / 60 * 1.4);
  // The voiced ones carry DRED: the loop is about two-thirds syllables.
  expect(receive.report.receive.dredPackets / receive.report.receive.packets).toBeGreaterThan(0.5);
  expect(receive.report.receive.gaps).toBe(0);
  expect(receive.report.receive.restarts).toBe(0);
  // At most the 40 kbit/s DRED is given, headers aside.
  expect(send.send.bytesOut * 8 / (send.send.packets * 60)).toBeLessThan(42);
});

test('rebuilds what the network lost and the browser plays it', async({page}) => {
  // Two packets of every 23 (120 ms, 8.7%).
  await page.evaluate(() => window.callOpusDred.start({period: 23, burst: 2, receive: true}));
  await page.waitForTimeout(12000);
  const {receive, inbound} = await page.evaluate(() => window.callOpusDred.state());
  const stats = receive.report.receive;

  expect(receive.report.errors).toBe(0);
  expect(receive.lostPackets).toBeGreaterThan(10);
  expect(stats.gaps).toBeGreaterThan(5);
  // The gaps in speech are rebuilt (those in silence have no DRED to come from).
  expect(stats.rebuiltMs).toBeGreaterThan(stats.lostMs * 0.4);
  expect(stats.transcodedPackets).toBeGreaterThan(0);
  // What was owed is worked off.
  expect(stats.maxOwedMs).toBeLessThan(500);
  // The browser decodes the packets that carry owed audio: it conceals about
  // the lost share of the time, not those packets as well.
  const concealed = inbound.concealedSamples / inbound.totalSamplesReceived;
  const lost = receive.lostPackets / (receive.lostPackets + receive.deliveredPackets);
  expect(concealed).toBeLessThan(lost * 1.5 + 0.02);
});
