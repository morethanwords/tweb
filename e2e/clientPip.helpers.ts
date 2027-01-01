import {expect, Page} from '@playwright/test';
import {test as base} from './workerContext';

/*
 * The client moved into a Document Picture-in-Picture window, for real: headless Chromium opens one on a press
 * (`documentPictureInPicture.requestWindow`), and it comes to the test as a page of the context.
 */

/**
 * What a suite of the Document PiP window runs on: Chromium, which alone has the window, and a browser context of each
 * test's own, which the window is a page of.
 */
export function useClientPip(test: Pick<typeof base, 'use' | 'skip'>) {
  test.use({freshContext: true});
  test.skip(({browserName}) => browserName !== 'chromium', 'Document Picture-in-Picture is Chromium\'s alone');
}

/**
 * Moves the client into a Document PiP window by a press, as its menu entry does, and gives that window. The page keeps
 * `clientPip` (`@components/clientPip`) on its window, to bring the client back with.
 */
export async function openClientPip(page: Page) {
  await page.evaluate(async() => {
    const clientPip = await window.e2eImport('/src/components/clientPip.tsx');
    (window as any).clientPip = clientPip;
    const button = document.createElement('button');
    button.className = 'pip-open';
    button.textContent = 'Picture-in-Picture';
    button.style.cssText = 'position:fixed;bottom:0;inset-inline-start:0;z-index:1';
    button.addEventListener('click', () => {
      button.remove();
      clientPip.default();
    }, {once: true});
    document.body.append(button);
  });

  const pip = page.context().waitForEvent('page');
  await page.locator('.pip-open').click();
  await page.waitForFunction(() => (window as any).clientPip.isClientPipOpen());
  return pip;
}

/** Brings the client back into the tab, as its menu entry does, and waits for the window to go */
export async function closeClientPip(page: Page, pip: Page, message?: string) {
  await page.evaluate(() => (window as any).clientPip.closeClientPip());
  await expect.poll(() => pip.isClosed(), message).toBe(true);
}
