import {createEffect, createSignal, on, onCleanup} from 'solid-js';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import rootScope from '@lib/rootScope';
import * as api from '@/plugins/assistant/api';
import {assistantSettings as settings} from '@/plugins/assistant/settings';

const POLL_MS = 1500;
const CONNECT_POLL_MS = 700;

/** `tg://login?token=…`, what a login QR code holds. */
function parseLoginToken(url: string) {
  const token = /^tg:\/\/login\?token=([\w-]+)$/.exec(url)?.[1];
  if(!token) throw new Error('The companion sent a login this browser cannot approve.');
  return Uint8Array.from(atob(token.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
}

const describeError = (err: unknown) => {
  const {type, message} = err as ApiError;
  return type ? `Telegram did not let the companion in: ${type}` : message;
};

/**
 * The companion as the open screen sees it. Asks for its state again while it
 * is on the way to another one, and only then.
 */
export default function createCompanion() {
  const [state, setState] = createSignal<api.CompanionState>();
  /** The login under way, if one is. */
  const [connecting, setConnecting] = createSignal<api.ConnectState>();
  const [error, setError] = createSignal<string>();
  const token = () => settings.values.token;

  let timeout: number, disposed = false, asked = 0, attempt = 0, ticket: string | undefined;

  const fail = async(err: unknown) => {
    const {code, message} = err as api.CompanionError;
    // the companion was disconnected elsewhere: this browser has to connect anew
    if(code === 'no_access') return settings.set('token', '');
    setError(message);
  };

  const refresh = async() => {
    clearTimeout(timeout);
    const usedToken = token();
    if(!usedToken || disposed) return;

    const id = ++asked;
    const isStale = () => disposed || id !== asked || usedToken !== token();
    let next: api.CompanionState;
    try {
      next = await api.getStatus(usedToken);
    } catch(err) {
      if(isStale()) return;
      setState(undefined);
      return fail(err);
    }

    if(isStale()) return;
    setError(undefined);
    setState(next);
    if(next.status === 'starting' || next.status === 'connecting') {
      timeout = window.setTimeout(refresh, POLL_MS);
    }
  };

  const cancelConnect = async() => {
    ++attempt;
    const cancelled = ticket;
    ticket = undefined;
    setConnecting(undefined);
    if(cancelled) await api.cancelConnect(cancelled).catch(() => {});
  };

  /** Has the companion ask for a login and approves it from the account open here. */
  const connect = async() => {
    const managers = bindManagersToSession(rootScope.managers);
    setError(undefined);
    setConnecting({status: 'preparing'});
    const id = ++attempt;
    const isOver = () => id !== attempt;
    let own: string, approved: string | undefined;
    try {
      own = await api.startConnect();
      if(isOver()) {
        await api.cancelConnect(own).catch(() => {});
        return;
      }
      ticket = own;

      for(;;) {
        const next = await api.getConnect(own);
        if(isOver()) return;
        if(next.status === 'failed') throw new Error(next.error);
        if(next.status === 'done') {
          ticket = undefined;
          await settings.set('token', next.token);
          setConnecting(undefined);
          return;
        }

        setConnecting(next);
        // the companion asks for another login when one runs out
        if(next.status === 'approve' && next.url !== approved) {
          approved = next.url;
          // no manager of tweb's has this method, and the fork adds none to upstream's files
          await managers.apiManager.invokeApi('auth.acceptLoginToken', {token: parseLoginToken(next.url)});
        }
        await new Promise((resolve) => setTimeout(resolve, CONNECT_POLL_MS));
        if(isOver()) return;
      }
    } catch(err) {
      if(isOver()) return;
      await cancelConnect();
      setError(describeError(err));
    }
  };

  createEffect(on(token, () => {
    setState(undefined);
    refresh();
  }));

  onCleanup(() => {
    disposed = true;
    clearTimeout(timeout);
    cancelConnect();
  });

  return {
    state,
    connecting,
    error,
    hasAccess: () => !!token(),
    refresh,
    connect,
    cancelConnect,
    sendPassword: async(password: string) => {
      setError(undefined);
      try {
        await api.sendPassword(ticket!, password);
        setConnecting({status: 'checking'});
      } catch(err) {
        await fail(err);
      }
    },
    disconnect: async() => {
      try {
        await api.disconnect(token());
        await settings.set('token', '');
      } catch(err) {
        await refresh();
        if(!disposed) await fail(err);
      }
    },
    getChats: (refresh?: boolean) => api.getChats(token(), refresh)
  };
}

export type Companion = ReturnType<typeof createCompanion>;
