import {expect, test} from '@playwright/test';
import {createSweepRecorder} from './focusPixels.helpers';

test('the sign-in screens show visible keyboard focus', async({page}, testInfo) => {
  test.setTimeout(15 * 60_000);

  await page.goto('/?a11y=1');
  await page.locator('#auth-pages').waitFor({state: 'visible', timeout: 120_000});
  await page.waitForTimeout(2500);

  const run = createSweepRecorder(page, testInfo, 'pixel-auth-progress.json');

  await run.sweep('auth:qr', '#auth-pages');

  const byPhone = page.getByRole('button', {name: /phone number|номер/i}).first();
  if(await byPhone.isVisible().catch(() => false)) {
    await byPhone.click();
    await page.waitForTimeout(2500);
    await run.sweep('auth:phone', '#auth-pages');

    const country = page.locator('#auth-pages [role="combobox"]').first();
    if(await country.count()) {
      await country.focus();
      await page.waitForTimeout(1500);
      await run.sweep('auth:country-list', '#auth-pages');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(800);
    } else {
      await run.note('country picker: the phone screen has no combobox');
    }
  } else {
    await run.note('phone sign-in: no button to reach it');
  }

  await testInfo.attach('focus-pixels-auth.json', {
    body: JSON.stringify({walked: run.walked, totalStops: run.total(), findings: run.findings, notes: run.notes}, null, 2),
    contentType: 'application/json'
  });

  console.log('AUTHSWEEP stops=' + run.total() + ' findings=' + run.findings.length +
    ' notes=' + JSON.stringify(run.notes));

  expect(run.total(), 'the sweep never got past the first sign-in screen').toBeGreaterThan(8);
  expect(run.findings, run.summary()).toEqual([]);
});
