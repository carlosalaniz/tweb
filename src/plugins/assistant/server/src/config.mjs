import {homedir} from 'node:os';
import {join} from 'node:path';

/** @typedef {{host: string, port: number, dataDir: string, credentials?: {apiId: number, apiHash: string}}} Config */

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {Config}
 */
export function readConfig(env) {
  const port = Number(env.PORT || 8787);
  if(!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT is not a port number');

  const id = env.TELEGRAM_API_ID?.trim();
  const apiHash = env.TELEGRAM_API_HASH?.trim();
  if(!id !== !apiHash) throw new Error('Set both TELEGRAM_API_ID and TELEGRAM_API_HASH, or neither');
  if(id && !/^[1-9]\d*$/.test(id)) throw new Error('TELEGRAM_API_ID is not a number');

  return {
    host: env.HOST || '127.0.0.1',
    port,
    // not in the checkout: tweb's dev server serves any file of it, and this folder holds the Telegram session
    dataDir: env.DATA_DIR || join(homedir(), '.tweb-assistant'),
    credentials: id && apiHash ? {apiId: Number(id), apiHash} : undefined
  };
}
