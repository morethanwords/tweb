import {vi} from 'vitest';

export const APP_URL = 'https://web.telegram.org/k/';

/** A push as the browser hands it to the service worker with `windows` open. `handled` is what the worker holds the event by */
export function deliverPush(payload: unknown, windows: any[] = []) {
  const showNotification = vi.fn(async(_title: string, _options: NotificationOptions) => {});
  Object.assign(window, {registration: {showNotification}, clients: {matchAll: async() => windows}});
  let handled: Promise<unknown> | undefined;
  window.dispatchEvent(Object.assign(new Event('push'), {
    data: {json: () => structuredClone(payload)},
    waitUntil: (promise: Promise<unknown>) => handled = promise
  }));
  return {showNotification, handled};
}
