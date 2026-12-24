/*
 * One of upstream's Vite configs, loaded as it is, with the core patches put
 * in front of its plugins. `src/plugins/vite*.config.ts` are thin uses of it;
 * upstream's configs themselves are never edited.
 */

import {loadConfigFromFile, type ConfigEnv, type UserConfig} from 'vite';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import corePatchesPlugin from './vitePlugin';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

// what a web server in front of tweb does: the assistant plugin's companion answers under tweb's own address
const PROXY = {'/assistant/': process.env.TWEB_ASSISTANT_URL || 'http://127.0.0.1:8787'};

export default async function withPlugins(env: ConfigEnv, upstreamConfig: string): Promise<UserConfig> {
  const baseFile = resolve(ROOT, upstreamConfig);
  const loaded = await loadConfigFromFile(env, baseFile, ROOT);
  if(!loaded) {
    throw new Error(`tweb-plugins: could not load ${baseFile}`);
  }

  const base = loaded.config;
  return {
    ...base,
    root: base.root ?? ROOT,
    server: {...base.server, proxy: {...base.server?.proxy, ...PROXY}},
    plugins: [corePatchesPlugin(ROOT), ...(base.plugins ?? [])]
  };
}
