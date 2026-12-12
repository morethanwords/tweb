import {getCurrentAccountFromURL} from '@lib/accounts/getCurrentAccountFromURL';
import {ActiveAccountNumber} from '@lib/accounts/types';

/** A tab switches accounts in place and says so (`tabAccount`), but its client `url` stays the one it was opened with (Chromium does not follow `history`). A fresh worker asks every tab (`hello`) before falling back to the url. */
const ANSWER_TIMEOUT = 300;

const accounts: Map<string, ActiveAccountNumber> = new Map();
const waiting: Map<string, Array<() => void>> = new Map();

export function setClientAccount(clientId: string, accountNumber: ActiveAccountNumber) {
  accounts.set(clientId, accountNumber);
  waiting.get(clientId)?.forEach((resolve) => resolve());
  waiting.delete(clientId);
}

export function deleteClientAccount(clientId: string) {
  accounts.delete(clientId);
  waiting.delete(clientId);
}

export default async function getClientAccount(client: Client): Promise<ActiveAccountNumber> {
  if(!accounts.has(client.id)) {
    await new Promise<void>((resolve) => {
      const list = waiting.get(client.id) ?? [];
      list.push(resolve);
      waiting.set(client.id, list);
      setTimeout(resolve, ANSWER_TIMEOUT);
    });

    if(!accounts.has(client.id)) {
      accounts.set(client.id, getCurrentAccountFromURL(client.url));
    }
  }

  return accounts.get(client.id);
}
