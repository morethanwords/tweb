import {expect} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

test('a playback bar takes every time it shows as a valid value', async({page}) => {
  await preparePopupSandbox(page, false);
  const invalid = await page.evaluate(async() => {
    const {default: MediaProgressLine} = await window.e2eImport('/src/components/mediaProgressLine.ts');
    const media = document.createElement('audio');
    const duration = 83.946667;
    const line = new MediaProgressLine();
    line.setMedia({media, duration});
    document.body.append(line.container);
    const seek = (line.container as HTMLElement).querySelector<HTMLInputElement>('input[type="range"]');
    const found: string[] = [];
    for(let time = 0; time < duration; time += 0.0371) {
      media.currentTime = time;
      line.setProgress();
      if(!seek.validity.valid && found.length < 3) {
        found.push(`${seek.value}: ${seek.validationMessage}`);
      }
    }

    line.container.remove();
    return found;
  });

  expect(invalid).toEqual([]);
});
