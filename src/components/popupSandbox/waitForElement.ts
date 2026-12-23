import pause from '@helpers/schedulers/pause';

export default async function waitForElement<T extends HTMLElement = HTMLElement>(selector: string, attempts = 50, interval = 20) {
  for(let attempt = 0; attempt < attempts; ++attempt) {
    const element = document.querySelector<T>(selector);
    if(element) return element;
    await pause(interval);
  }
}

export async function clickWhenShown(selector: string) {
  (await waitForElement(selector))?.click();
}
