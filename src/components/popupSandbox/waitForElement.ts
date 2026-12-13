import pause from '@helpers/schedulers/pause';

/** `selector`, once the story's popup has put it up (by default up to a second); nothing when it never does */
export default async function waitForElement<T extends HTMLElement = HTMLElement>(selector: string, attempts = 50, interval = 20) {
  for(let attempt = 0; attempt < attempts; ++attempt) {
    const element = document.querySelector<T>(selector);
    if(element) return element;
    await pause(interval);
  }
}

/** clicks `selector` the way a user does, once it is up */
export async function clickWhenShown(selector: string) {
  (await waitForElement(selector))?.click();
}
