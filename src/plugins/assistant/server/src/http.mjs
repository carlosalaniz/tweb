import {createServer} from 'node:http';
import {ApiError} from './errors.mjs';

const PREFIX = '/assistant/api';
const MAX_BODY = 16 * 1024;

/**
 * @param {import('node:http').IncomingMessage} req
 * @returns {Promise<Record<string, unknown>>}
 */
async function readBody(req) {
  if(!req.headers['content-type']?.startsWith('application/json')) {
    throw new ApiError(415, 'bad_request', 'Expected JSON.');
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if(size > MAX_BODY) throw new ApiError(413, 'bad_request', 'The request is too large.');
    chunks.push(chunk);
  }

  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(body && typeof body === 'object') return body;
  } catch{}
  throw new ApiError(400, 'bad_request', 'Expected JSON.');
}

/**
 * No CORS headers on purpose: only pages of the address that serves
 * `/assistant` may call it.
 *
 * tweb's service worker takes any URL whose second-to-last part is `stream`,
 * `d`, `download`, `share` or `ping` for its own, so no route may look so.
 *
 * @param {{
 *   telegram: Pick<import('./telegram.mjs').Telegram, 'state' | 'getChats'>,
 *   connector: Pick<import('./connector.mjs').Connector, 'start' | 'getState' | 'submitPassword' | 'cancel' | 'disconnect'>,
 *   store: import('./store.mjs').Store,
 *   log?: (message: string) => void
 * }} options
 */
export function createApi({telegram, connector, store, log = console.error}) {
  /** @typedef {{req: import('node:http').IncomingMessage, url: URL, token: string}} Context */
  /**
   * Open to a browser that has no access yet. All but the first take the
   * ticket it answers with, in place of an access token.
   * @type {Record<string, (ctx: Context) => unknown>}
   */
  const publicRoutes = {
    'GET /health': () => ({ok: true}),
    'POST /connect': () => ({ticket: connector.start()}),
    'GET /connect': ({token}) => connector.getState(token),
    'POST /connect/password': async({req, token}) => connector.submitPassword(token, (await readBody(req)).password),
    'DELETE /connect': ({token}) => connector.cancel(token)
  };
  /** @type {Record<string, (ctx: Context) => unknown>} */
  const routes = {
    'GET /status': () => telegram.state,
    'POST /disconnect': () => connector.disconnect(),
    'GET /chats': async({url}) => ({chats: await telegram.getChats({refresh: url.searchParams.has('refresh')})})
  };

  return createServer(async(req, res) => {
    /**
     * @param {number} status
     * @param {unknown} body
     */
    const send = (status, body) => {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      });
      res.end(JSON.stringify(body ?? {ok: true}));
    };

    try {
      const url = new URL(req.url ?? '/', 'http://companion');
      const key = url.pathname.startsWith(PREFIX + '/') ? `${req.method} ${url.pathname.slice(PREFIX.length)}` : '';
      const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
      const ctx = {req, url, token};

      if(Object.hasOwn(publicRoutes, key)) return send(200, await publicRoutes[key](ctx));
      if(!store.hasToken(token)) throw new ApiError(401, 'no_access', 'This browser is not connected to the companion.');
      if(!Object.hasOwn(routes, key)) throw new ApiError(404, 'not_found', 'No such route.');
      send(200, await routes[key](ctx));
    } catch(err) {
      if(err instanceof ApiError) return send(err.status, {error: err.code, message: err.message});
      log(`request failed: ${err instanceof Error ? err.stack : err}`);
      send(500, {error: 'internal', message: 'The companion failed. Its log says why.'});
    }
  });
}
