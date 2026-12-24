import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {readConfig} from './config.mjs';
import {Connector} from './connector.mjs';
import {createApi} from './http.mjs';
import {Store} from './store.mjs';
import {Telegram} from './telegram.mjs';

// the session file can act as the account: nobody else on the machine may read it
process.umask(0o077);

const config = readConfig(process.env);
mkdirSync(config.dataDir, {recursive: true, mode: 0o700});

const store = new Store(join(config.dataDir, 'companion.db'));
const telegram = new Telegram({sessionFile: join(config.dataDir, 'telegram.session'), credentials: config.credentials});
const connector = new Connector({telegram, store, dir: config.dataDir});
if(!config.credentials) {
  console.warn('TELEGRAM_API_ID and TELEGRAM_API_HASH are not set. Create an app at https://my.telegram.org');
}

await telegram.start();
const server = createApi({telegram, connector, store});
server.listen(config.port, config.host, () => {
  console.log(`Companion listening on ${config.host}:${config.port}`);
});

let stopping = false;
const stop = async() => {
  if(stopping) return;
  stopping = true;
  server.close();
  server.closeAllConnections();
  await connector.close();
  await telegram.close();
  store.close();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
