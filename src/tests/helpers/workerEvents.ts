/**
 * Hands the tab an event of an account as the shared worker does, through apiManagerProxy's listener (the proxy is
 * imported on the first call, so a test's mocks and globals are in place by then)
 */
export async function sendFromAccount(name: string, accountNumber: number, args: any[] = []) {
  const {default: apiManagerProxy} = await import('@lib/apiManagerProxy');
  const listener = (apiManagerProxy as any).listeners.event.values().next().value;
  listener.callback({name, args, accountNumber});
}
