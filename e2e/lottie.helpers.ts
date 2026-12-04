import type {Page} from '@playwright/test';
import {readFileSync} from 'fs';
import {resolve} from 'path';
import {PNG} from 'pngjs';
import {countDifferingPixels} from './focusPixels.helpers';

// * a box a spec screenshots stands above everything the app draws
export const SCREENSHOT_HOST_Z_INDEX = 2147483647;

// * the app's own animations: on disk, and where the page gets them
export const LOTTIE_ASSETS_DIR = resolve(__dirname, '..', 'public', 'assets', 'tgs');
export const lottieAssetUrl = (fileName: string) => '/assets/tgs/' + fileName;

/** One of the app's own animations, by its file name: where the page gets it, and what it holds */
export function lottieAsset(fileName: string) {
  return {
    url: lottieAssetUrl(fileName),
    animation: JSON.parse(readFileSync(resolve(LOTTIE_ASSETS_DIR, fileName), 'utf8'))
  };
}

/** The app, opened as far as its Lottie loader: the boot mounts it on window and connects its workers */
export async function openLottiePage(page: Page, url = '/') {
  await page.goto(url);
  await page.waitForFunction(
    () => typeof (window as any).lottieLoader?.loadAnimationFromURL === 'function',
    null,
    {timeout: 30_000}
  );
}

/** What the page leaves unhandled from its first script on, kept in `window.unhandledRejections`: an error's type, or the reason */
export function recordUnhandledRejections(page: Page) {
  return page.addInitScript(() => {
    (window as any).unhandledRejections = [];
    window.addEventListener('unhandledrejection', (event) => {
      (window as any).unhandledRejections.push(String(event.reason?.type ?? event.reason));
    });
  });
}

export function unhandledRejections(page: Page) {
  return page.evaluate((): string[] => (window as any).unhandledRejections);
}

/**
 * The share of a screenshot's pixels that differ from a solid background by more than `threshold`, summed over red,
 * green and blue: a canvas handed over to a worker cannot be read back, so what it shows is told from a screenshot
 */
export function nonBackgroundFraction(png: Buffer, bg: {r: number, g: number, b: number}, threshold: number) {
  const shot = PNG.sync.read(png);
  const background = new PNG({width: shot.width, height: shot.height});
  for(let i = 0; i < background.data.length; i += 4) {
    background.data.set([bg.r, bg.g, bg.b, 255], i);
  }

  return countDifferingPixels(shot, background, threshold) / (shot.width * shot.height);
}
