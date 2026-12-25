/**
 * The seed accounts are PRODUCTION accounts, so the login code is not
 * deterministic — it is delivered, in-app, as a message in the Telegram
 * service chat (777000). The still-authorized seed session is used to read it.
 *
 * A seed with `"isTest": 1` is an account on the test DCs (0: a production one, said outright):
 * it is minted there, whatever TG_API_PROD_DC says, and the preview seed it gives keeps the
 * flag, so the preview boots in test mode too. A test number (99966XYYYY) gets no code at all -
 * it is X, repeated.
 *
 * Run (production seed):
 *   TG_API_TEST=1 TG_API_PROD_DC=1 TG_API_SEED=./tmp/seed.json \
 *     pnpm test src/tests/api/previewAuth
 */

import {execFileSync} from 'child_process';
import {readFileSync, mkdirSync} from 'fs';
import {dirname, join, resolve} from 'path';
import {DC_IDS} from '@lib/accounts/constants';
import writeAtomic from '../helpers/writeAtomic';
import {createTestClient, AccountSeed, TrueDcSeed} from './harness';
// @ts-ignore — plain node helper
import {acquireDirLock} from '../../../scripts/lock-utils.mjs';

const ENABLED = process.env.TG_API_TEST === '1';
const seedPath = process.env.TG_API_SEED;
const describeOrSkip = ENABLED && seedPath ? describe : describe.skip;

// cloud (2FA) password for the seed accounts is a single space
const CLOUD_PASSWORD = ' ';
const TELEGRAM_SERVICE_ID = 777000;
const CODE_LOCK_TIMEOUT_MS = 180_000;

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function defaultAccountLockDir(): string {
  if(process.env.PREVIEW_MINT_CODE_LOCK_DIR) return process.env.PREVIEW_MINT_CODE_LOCK_DIR;
  try {
    const commonDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd: __dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if(commonDir) return join(dirname(commonDir), 'tmp');
  } catch{}
  return resolve(__dirname, '../../../tmp');
}

function stopClient(client: Awaited<ReturnType<typeof createTestClient>> | undefined) {
  if(!client) return;
  const networkerFactory: any = client.managers.networkerFactory;
  networkerFactory.stopAll();
  for(const networker of [...(networkerFactory.networkers || [])]) {
    try {
      networker.changeTransport();
      networker.destroy();
    } catch{}
  }
  client.dispose();
}

/**
 * The code a test-DC test number (99966XYYYY) logs in with: no code is sent, it is the DC's digit
 * X repeated - https://core.telegram.org/api/auth#test-accounts
 */
function getTestNumberLoginCode(phone: string, codeLength: number): string | undefined {
  const match = phone.match(/^99966(\d)\d{4}$/);
  return match ? match[1].repeat(codeLength) : undefined;
}

function extractLoginCode(text: string, codeLength: number): string | undefined {
  if(!text) return undefined;
  // Telegram may print the code split by a space/hyphen ("12 345"): join those
  const joined = text.replace(/(\d)[\s\-]+(\d)/g, '$1$2');
  const standalone = joined.match(new RegExp(`(?<!\\d)\\d{${codeLength}}(?!\\d)`));
  return standalone?.[0];
}

/**
 * The harness boots the full manager stack, whose managers fire authenticated
 * startup requests (sticker sets, attach-menu bots, content settings, …). On a
 * not-yet-logged-in login client those would 401 and spiral into forced
 * logouts / unhandled rejections. A real login screen issues none of them, so
 * we mute every API call that is not part of the login flow — booting the
 * harness into a genuine "logged out" state. Returns a restore function.
 */
async function muteManagerStorm(): Promise<() => void> {
  const {ApiManager} = await import('@appManagers/apiManager');
  const proto: any = ApiManager.prototype;

  const allowed = (method: string) =>
    typeof method === 'string' && (
      method.startsWith('auth.') ||
      method.startsWith('help.') ||
      method === 'account.getPassword' ||
      method === 'users.getUsers' ||
      method === 'messages.getHistory'
    );
  const hang = () => new Promise(() => {});

  const originals: Record<string, any> = {};
  for(const name of ['invokeApi', 'invokeApiAfter', 'invokeApiSingle']) {
    originals[name] = proto[name];
    proto[name] = function(method: string, ...rest: any[]) {
      return allowed(method) ? originals[name].call(this, method, ...rest) : hang();
    };
  }
  originals.invokeApiSingleProcess = proto.invokeApiSingleProcess;
  proto.invokeApiSingleProcess = function(o: any) {
    return allowed(o?.method) ? originals.invokeApiSingleProcess.call(this, o) : hang();
  };
  // a 406 AUTH_KEY_DUPLICATED on the seed (a live tab holds its key) answers
  // with logOut() — auth.logOut on every DC, which the allow-list above lets
  // through. A failed mint must never revoke the seed it minted from.
  originals.logOut = proto.logOut;
  proto.logOut = () => Promise.resolve();

  return () => {
    for(const name in originals) proto[name] = originals[name];
  };
}

describeOrSkip('preview auth', () => {
  test('mint a fresh independent authorization for a preview', async() => {
    const seed = JSON.parse(readFileSync(seedPath!, 'utf8')) as AccountSeed;
    const testDc = seed.isTest !== undefined ? !!seed.isTest : process.env.TG_API_PROD_DC !== '1';
    const homeDc = seed.dcId as TrueDcSeed;

    // * before anything of the network loads: the transports work the test servers' addresses out
    // * once, as their module is evaluated - and muting the managers below loads the stack already
    if(testDc) {
      (await import('@config/modes')).default.test = true;
    }

    const restoreApi = await muteManagerStorm();

    let fresh: Awaited<ReturnType<typeof createTestClient>> | undefined;
    try {
      const freshSeed: AccountSeed = {userId: seed.userId, dcId: seed.dcId, authKeys: {}};
      fresh = await createTestClient({seed: freshSeed, testDc, accountNumber: 2});

      // Pre-warm fresh's brand-new home DC auth key while waiting for the per-account master lock.
      const freshReady = fresh.apiManager.getNetworker(homeDc);
      freshReady.catch(() => {});

      const App = (await import('@config/app')).default;
      // Reuse the shared `.preview-mint.lock` path under the main checkout's `tmp/` so concurrent
      // mints stay mutually exclusive with older worktree scripts and archive.sh while only holding
      // the lock across `probe`'s master-key / 777000 login-code window (not Vitest boot or DC 1..5 keygen).
      // Use a 240s stale threshold without PID because older shell scripts create this dir without a pid file.
      const mintLockPath = process.env.PREVIEW_MINT_CODE_LOCK ||
        join(defaultAccountLockDir(), '.preview-mint.lock');

      let auth: any;
      let needsPassword = false;
      let probe: Awaited<ReturnType<typeof createTestClient>> | undefined;
      const releaseAccountLock = await acquireDirLock(mintLockPath, {
        staleWithoutPidMs: 240_000,
        waitMs: CODE_LOCK_TIMEOUT_MS,
        pollMs: 200,
        label: 'previewAuth mint lock'
      });
      try {
        probe = await createTestClient({seed, testDc, accountNumber: 1});
        const servicePeer = {_: 'inputPeerUser', user_id: TELEGRAM_SERVICE_ID, access_hash: '0'};
        const serviceHistory = (limit: number) => probe!.apiManager.invokeApi('messages.getHistory', {
          peer: servicePeer as any,
          offset_id: 0,
          offset_date: 0,
          add_offset: 0,
          limit,
          max_id: 0,
          min_id: 0,
          hash: '0'
        });

        const [probeSelf]: [any, any] = await Promise.all([
          probe.apiManager.invokeApi('users.getUsers', {
            id: [{_: 'inputUserSelf'}]
          }),
          freshReady
        ]);
        const phone: string = String(probeSelf?.[0]?.phone || '').replace(/\D/g, '');
        console.log(`[previewAuth] seed account: userId=${seed.userId} dc=${homeDc} phone=${phone}`);
        expect(phone.length).toBeGreaterThan(0);

        const isDeterministicTestPhone = !!(testDc && getTestNumberLoginCode(phone, 5));
        const beforeHistory: any = isDeterministicTestPhone ? undefined : await serviceHistory(1);
        const beforeTopId: number = beforeHistory?.messages?.[0]?.id || 0;

        const sentCode: any = await fresh.apiManager.invokeApi('auth.sendCode', {
          phone_number: phone,
          api_id: App.id,
          api_hash: App.hash,
          settings: {_: 'codeSettings', pFlags: {}}
        });
        expect(sentCode?.phone_code_hash).toBeTruthy();
        const codeLength: number = sentCode?.type?.length || 5;
        console.log(`[previewAuth] auth.sendCode ok — type=${sentCode?.type?._} length=${codeLength}`);

        let code: string | undefined = testDc ? getTestNumberLoginCode(phone, codeLength) : undefined;
        for(let attempt = 0; attempt < 60 && !code; attempt++) {
          await delay(500);
          const history: any = await serviceHistory(5);
          for(const message of history?.messages || []) {
            if(message.id <= beforeTopId || typeof message.message !== 'string') continue;
            const candidate = extractLoginCode(message.message, codeLength);
            if(candidate) {
              code = candidate;
              break;
            }
          }
        }
        if(!code) {
          throw new Error(
            `[previewAuth] login code not found (sendCode type=${sentCode?.type?._}). ` +
            'A production account with an active session should receive it in-app (777000).'
          );
        }
        console.log(`[previewAuth] login code received: ${code}`);

        try {
          auth = await fresh.apiManager.invokeApi('auth.signIn', {
            phone_number: phone,
            phone_code_hash: sentCode.phone_code_hash,
            phone_code: code
          }, {ignoreErrors: true});
        } catch(err: any) {
          if(err?.type === 'SESSION_PASSWORD_NEEDED') needsPassword = true;
          else throw err;
        }

        const probeSelfAgain: any = await probe.apiManager.invokeApi('users.getUsers', {
          id: [{_: 'inputUserSelf'}]
        });
        expect(String(probeSelfAgain?.[0]?.id)).toBe(String(seed.userId));
      } finally {
        stopClient(probe);
        releaseAccountLock();
      }

      if(needsPassword) {
        console.log('[previewAuth] SESSION_PASSWORD_NEEDED — checking cloud password');
        const passwordState = await fresh.managers.passwordManager.getState();
        auth = await fresh.managers.passwordManager.check(CLOUD_PASSWORD, passwordState);
      }

      expect(auth?._).toBe('auth.authorization');
      expect(String(auth.user?.id)).toBe(String(seed.userId));

      const AccountController = (await import('@lib/accounts/accountController')).default;
      const sessionStorage = (await import('@lib/sessionStorage')).default;
      await AccountController.whenUpdated(2);
      const account2: any = await sessionStorage.get('account2' as any);
      const newKey: string = account2?.[`dc${homeDc}_auth_key`];
      const seedKey = seed.authKeys[homeDc]?.key;

      expect(newKey?.length).toBe(512);
      expect(newKey).not.toBe(seedKey);

      const freshSelf: any = await fresh.apiManager.invokeApi('users.getUsers', {
        id: [{_: 'inputUserSelf'}]
      });
      expect(String(freshSelf?.[0]?.id)).toBe(String(seed.userId));

      // a fresh login only touches the home DC, but the browser boots on App.baseDcId (2): an authorized call to every other DC makes tweb export/import
      // the auth and persist each dc{n}_auth_key into account2
      const lastDcId = testDc ? 3 : 5;
      const otherDcs = DC_IDS.filter((dcId) => dcId <= lastDcId && dcId !== homeDc);
      await Promise.all(otherDcs.map(async(dcId) => {
        try {
          await fresh!.apiManager.invokeApi('users.getUsers', {
            id: [{_: 'inputUserSelf'}]
          }, {dcId});
          console.log(`[previewAuth] authorized dc${dcId}`);
        } catch(err: any) {
          console.log(`[previewAuth] dc${dcId} authorize skipped: ${err?.type || err}`);
        }
      }));
      await AccountController.whenUpdated(2);

      let timeOffset: number | undefined;
      try {
        timeOffset = await sessionStorage.get('server_time_offset' as any) as number;
      } catch{}
      const previewSeed: AccountSeed = {
        userId: seed.userId,
        dcId: seed.dcId,
        authKeys: {},
        timeOffset: timeOffset ?? undefined,
        isTest: testDc || undefined
      };
      const account2Final: any = await sessionStorage.get('account2' as any);
      for(const dcId of DC_IDS) {
        const key = account2Final?.[`dc${dcId}_auth_key`];
        const salt = account2Final?.[`dc${dcId}_server_salt`];
        if(key && salt) previewSeed.authKeys[dcId] = {key, salt};
      }

      const outPath = process.env.PREVIEW_SEED_OUT || './tmp/seed-preview.json';
      mkdirSync(dirname(outPath), {recursive: true});
      writeAtomic(outPath, JSON.stringify(previewSeed, null, 2), {
        tmpPath: `${outPath}.tmp.${process.pid}`,
        mode: 0o600
      });
      console.log(`[previewAuth] OK — fresh preview authorization written to ${outPath}`);
      console.log(`[previewAuth] seed key dc${homeDc}: ${seedKey?.slice(0, 16)}…`);
      console.log(`[previewAuth] new  key dc${homeDc}: ${newKey.slice(0, 16)}… (independent)`);
    } finally {
      stopClient(fresh);
      restoreApi();
    }
  }, 240_000);
});
