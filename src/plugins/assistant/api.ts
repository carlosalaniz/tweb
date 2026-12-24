/*
 * The companion's HTTP API (`server/src/http.mjs`). It is always asked at the
 * address tweb itself is served from; whatever serves tweb passes /assistant on.
 */

export type CompanionAccount = {id: number, name: string, username: string | null};

/** `server/src/telegram.mjs` has the same type. */
export type CompanionState =
  {status: 'unconfigured' | 'starting'} |
  {status: 'signed_out' | 'connecting', error?: string} |
  {status: 'connected', account: CompanionAccount};

/** `server/src/connector.mjs` has the same type. */
export type ConnectState =
  {status: 'preparing' | 'checking'} |
  {status: 'approve', url: string} |
  {status: 'password', hint: string | null, wrong: boolean} |
  {status: 'done', token: string} |
  {status: 'failed', error: string};

export type CompanionChat = {
  id: number,
  type: 'user' | 'bot' | 'group' | 'channel',
  title: string,
  username: string | null,
  members: number | null,
  archived: boolean,
  protected: boolean,
  lastMessageAt: number | null
};

export class CompanionError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const BASE = '/assistant/api';
const UNREACHABLE = 'The companion does not answer. Check that it runs and that this address passes /assistant to it.';

async function request<T>(method: string, path: string, options: {token?: string, body?: object} = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if(options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if(options.body) headers['Content-Type'] = 'application/json';

  let response: Response, result: any;
  try {
    response = await fetch(BASE + path, {
      method,
      headers,
      body: options.body && JSON.stringify(options.body),
      cache: 'no-store'
    });
    // without the companion a web server answers with a page of its own
    result = await response.json();
  } catch{
    throw new CompanionError('unreachable', UNREACHABLE);
  }

  if(response.ok) return result;
  throw typeof result?.error === 'string' ?
    new CompanionError(result.error, result.message) :
    new CompanionError('unreachable', UNREACHABLE);
}

/** Starts a login of the companion; the ticket it answers with follows that login. */
export const startConnect = () => request<{ticket: string}>('POST', '/connect').then(({ticket}) => ticket);
export const getConnect = (ticket: string) => request<ConnectState>('GET', '/connect', {token: ticket});
export const sendPassword = (ticket: string, password: string) =>
  request('POST', '/connect/password', {token: ticket, body: {password}});
export const cancelConnect = (ticket: string) => request('DELETE', '/connect', {token: ticket});

export const getStatus = (token: string) => request<CompanionState>('GET', '/status', {token});
export const disconnect = (token: string) => request('POST', '/disconnect', {token});
export const getChats = (token: string, refresh?: boolean) =>
  request<{chats: CompanionChat[]}>('GET', '/chats' + (refresh ? '?refresh' : ''), {token}).then(({chats}) => chats);
