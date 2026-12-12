import {test, expect} from '@playwright/test';

test.beforeEach(async({page}) => {
  await page.goto('/e2e/fixtures/callNoiseSuppression.html');
  await page.waitForFunction(() => !!window.callNoiseSuppression);
  expect(await page.evaluate(() => window.callNoiseSuppression.start())).toEqual({denoised: true});
});

test('sends the voice and drops the noise', async({page}) => {
  // Sample for a full microphone loop so the extrema include both the noise-only stretch and the voiced syllables.
  const levels = await page.evaluate(() => window.callNoiseSuppression.sample(6000));

  expect(Math.min(...levels.sent)).toBeLessThan(Math.min(...levels.microphone) - 25);
  expect(Math.abs(Math.max(...levels.sent) - Math.max(...levels.microphone))).toBeLessThan(6);

  const {status} = await page.evaluate(() => window.callNoiseSuppression.state());
  expect(status).toMatchObject({engine: 'rnnoise'});
  expect(status.bypassed).toBeUndefined();
  expect(status.reports).toBeGreaterThanOrEqual(4);
  expect(status.meanLoad).toBeGreaterThan(0);
  expect(status.meanLoad).toBeLessThan(0.4);
});

test('mutes through the track it sends', async({page}) => {
  await page.evaluate(() => window.callNoiseSuppression.setEnabled(false));
  // Let buffered audio play out before sampling after a mute or unmute.
  await page.waitForTimeout(500);
  const muted = await page.evaluate(() => window.callNoiseSuppression.sample(6000));
  expect(Math.max(...muted.sent)).toBeLessThan(-100);
  expect(Math.max(...muted.microphone)).toBeGreaterThan(-30);

  await page.evaluate(() => window.callNoiseSuppression.setEnabled(true));
  await page.waitForTimeout(500);
  const unmuted = await page.evaluate(() => window.callNoiseSuppression.sample(6000));
  expect(Math.max(...unmuted.sent)).toBeGreaterThan(Math.max(...unmuted.microphone) - 6);
});

test('reads as muted while the microphone is', async({page}) => {
  await page.evaluate(() => window.callNoiseSuppression.muteMicrophone(true));
  expect(await page.evaluate(() => window.callNoiseSuppression.state())).toMatchObject({
    sentMuted: true,
    sentEvents: ['mute']
  });

  await page.evaluate(() => window.callNoiseSuppression.muteMicrophone(false));
  expect(await page.evaluate(() => window.callNoiseSuppression.state())).toMatchObject({
    sentMuted: false,
    sentEvents: ['mute', 'unmute']
  });
});

test('releases the microphone when the sent track stops', async({page}) => {
  await page.evaluate(() => window.callNoiseSuppression.stopSent());
  expect(await page.evaluate(() => window.callNoiseSuppression.state())).toMatchObject({
    microphone: 'ended',
    sent: 'ended'
  });
});

test('ends the sent track when the microphone goes away', async({page}) => {
  await page.evaluate(() => window.callNoiseSuppression.endMicrophone());
  expect(await page.evaluate(() => window.callNoiseSuppression.state())).toMatchObject({
    microphone: 'ended',
    sent: 'ended',
    sentEnded: true
  });
});
