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
  let accountNumber = accounts.get(client.id);
  if(!accountNumber) {
    await new Promise<void>((resolve) => {
      const list = waiting.get(client.id) ?? [];
      list.push(resolve);
      waiting.set(client.id, list);
      setTimeout(resolve, ANSWER_TIMEOUT);
    });

    accountNumber = accounts.get(client.id);
    if(!accountNumber) {
      accountNumber = getCurrentAccountFromURL(client.url);
      accounts.set(client.id, accountNumber);
    }
  }

  return accountNumber;
}
