import type {Page} from '@playwright/test';
import {openStory} from '../popupSandbox.helpers';
import {clickKey, type FlowStep} from './flows';

export async function openEditor(page: Page, story: string) {
  const error = await openStory(page, story);
  if(error) throw new Error(`${story} threw: ${error}`);
  await clickKey(page, 'AccDescr.MediaActions');
  await clickKey(page, 'Edit');
  await page.locator('.media-editor__overlay[aria-busy="false"]').waitFor({timeout: 30_000});
}

export async function dismissToastAndPopups(page: Page) {
  await page.evaluate(async() => {
    const [{hideToast}, {destroyPopups}, {default: contextMenuController}] = await Promise.all([
      window.e2eImport('/src/components/toast.ts'),
      window.e2eImport('/src/components/popups/indexTsx.tsx'),
      window.e2eImport('/src/helpers/contextMenuController.ts')
    ]);
    contextMenuController.close();
    hideToast();
    destroyPopups();
  });
}

export function fixtureOverlay(item: string, show: (page: Page) => Promise<unknown>, {escape = false, popup = false, timeout = 10_000} = {}): FlowStep {
  return {
    item,
    surface: popup ? '.popup' : '.toasts-container',
    act: async(page) => {
      if(escape) await page.keyboard.press('Escape');
      await dismissToastAndPopups(page);
      await show(page);
      await page.locator(popup ? '.popup.active' : '.toast.is-visible').waitFor({timeout});
    }
  };
}
