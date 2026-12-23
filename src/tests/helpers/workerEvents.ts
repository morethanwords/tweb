export async function sendFromAccount(name: string, accountNumber: number, args: any[] = []) {
  const {default: apiManagerProxy} = await import('@lib/apiManagerProxy');
  const listener = (apiManagerProxy as any).listeners.event.values().next().value;
  listener.callback({name, args, accountNumber});
}
