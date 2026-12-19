// @vitest-environment node
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import pause from '@helpers/schedulers/pause';
import {needsModulesServer} from '../../playwright.popups.config';
// @ts-ignore — plain node helpers
import {computeE2eHash, namedE2eModules} from '../../scripts/e2e-hash.mjs';
// @ts-ignore — plain node helper
import {pruneOldBuilds} from '../../scripts/e2e-static-server.mjs';
import {processAlive} from '../../scripts/preview-dist';
import {startDeferredWebServers} from '../../scripts/testQueue';
import {useTempDir} from './helpers/tempDir';

const RUN_WITH_PARENT = path.resolve(__dirname, '../../scripts/run-with-parent.mjs');
const makeTempDir = useTempDir();

async function getFreePort() {
  const probe = http.createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (probe.address() as {port: number}).port;
  await new Promise<void>((resolve, reject) => probe.close((err) => err ? reject(err) : resolve()));
  return port;
}

describe('needsModulesServer', () => {
  it('starts the modules server for full runs and HotRerun-matching filters', () => {
    expect(needsModulesServer([])).toBe(true);
    expect(needsModulesServer(['--grep', 'opens cleanly'])).toBe(true);
    expect(needsModulesServer(['e2e/popupSandboxHotRerun.spec.ts'])).toBe(true);
    expect(needsModulesServer(['./e2e/popupSandboxHotRerun.spec.ts'])).toBe(true);
    expect(needsModulesServer([path.resolve(__dirname, '../../e2e/popupSandboxHotRerun.spec.ts')])).toBe(true);
    expect(needsModulesServer(['HotRerun\\.spec\\.ts$'])).toBe(true);
    expect(needsModulesServer(['/HotRerun/i'])).toBe(true);
    expect(needsModulesServer(['/HotRerun/i:7'])).toBe(true);
    expect(needsModulesServer(['e2e\\popupSandboxHotRerun.spec.ts'])).toBe(true);
    expect(needsModulesServer(['e2e\\\\popupSandboxHotRerun'])).toBe(true);
    expect(needsModulesServer(['--only-changed', 'main'])).toBe(true);
    expect(needsModulesServer(['--debug', 'inspector', '-g', 'a module run again'])).toBe(true);
    expect(needsModulesServer(['HotRerun'])).toBe(true);
    expect(needsModulesServer(['e2e/popupSandbox'])).toBe(true);
  });

  it('skips the modules server for narrowed runs of other specs', () => {
    expect(needsModulesServer(['e2e/popupSandboxRtl.spec.ts'])).toBe(false);
    expect(needsModulesServer(['--config=playwright.popups.config.ts', 'e2e/popupSandboxWidgets.spec.ts:12'])).toBe(false);
    expect(needsModulesServer(['/popupSandboxRtl\\.spec\\.ts$/'])).toBe(false);
    expect(needsModulesServer(['/popupSandboxRtl/i:7'])).toBe(false);
    expect(needsModulesServer(['popupSandboxLinks'])).toBe(false);
  });
});

describe('run-with-parent', () => {
  it('exits immediately if already reparented away from TWEB_PARENT_PID before startup', () => {
    const dir = makeTempDir('run-with-parent-early-');
    const marker = path.join(dir, 'ran');
    const target = path.join(dir, 'touch.mjs');
    fs.writeFileSync(target, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, '1');`);

    const res = spawnSync(process.execPath, [RUN_WITH_PARENT, target], {
      env: {...process.env, TWEB_PARENT_PID: '1'}
    });
    expect(res.status).toBe(0);
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('exits automatically when its parent process is SIGKILLed', async() => {
    const dir = makeTempDir('run-with-parent-');
    const childScript = path.join(dir, 'hold.mjs');
    const childPidFile = path.join(dir, 'child.pid');
    const childExitedFile = path.join(dir, 'child.exited');
    fs.writeFileSync(childScript, `
      import fs from 'node:fs';
      fs.writeFileSync(${JSON.stringify(childPidFile)}, String(process.pid));
      process.on('exit', () => fs.writeFileSync(${JSON.stringify(childExitedFile)}, '1'));
      setInterval(() => {}, 10000);
    `);

    const parent = spawn(process.execPath, ['-e', `
      const {spawn} = require('node:child_process');
      spawn(process.execPath, [${JSON.stringify(RUN_WITH_PARENT)}, ${JSON.stringify(childScript)}], {
        env: {...process.env, TWEB_PARENT_PID: String(process.pid), TWEB_PARENT_POLL_MS: '100'},
        stdio: 'ignore'
      });
      setInterval(() => {}, 10000);
    `], {stdio: 'ignore'});

    let childPid = 0;
    try {
      const waitStart = Date.now();
      while(!childPid && Date.now() - waitStart < 5000) {
        if(fs.existsSync(childPidFile)) {
          childPid = Number(fs.readFileSync(childPidFile, 'utf8').trim());
        } else {
          await pause(50);
        }
      }
      expect(childPid).toBeGreaterThan(0);
      expect(processAlive(childPid)).toBe(true);

      parent.kill('SIGKILL');
      const deadline = Date.now() + 3000;
      while(!fs.existsSync(childExitedFile) && Date.now() < deadline) {
        await pause(50);
      }
      expect(fs.existsSync(childExitedFile)).toBe(true);
    } finally {
      if(parent.pid && processAlive(parent.pid)) {
        try {
          parent.kill('SIGKILL');
        } catch{}
      }
      if(childPid && processAlive(childPid)) {
        try {
          process.kill(childPid, 'SIGKILL');
        } catch{}
      }
    }
  });
});

describe('startDeferredWebServers', () => {
  it('starts servers on demand, reuses or rejects occupied ports per reuseExistingServer, and stops spawned ones on teardown', async() => {
    const dir = makeTempDir('deferred-web-');
    const serverScript = path.join(dir, 'server.mjs');
    fs.writeFileSync(serverScript, `
      import http from 'node:http';
      const port = Number(process.argv[2]);
      const srv = http.createServer((_req, res) => { res.statusCode = 200; res.end('ok'); });
      srv.listen(port, '127.0.0.1');
    `);

    const port = await getFreePort();
    const url = `http://127.0.0.1:${port}/health`;
    const teardown = await startDeferredWebServers([{
      args: [RUN_WITH_PARENT, serverScript, String(port)],
      url,
      timeout: 5000
    }]);

    try {
      const res = await fetch(url);
      expect(res.status).toBe(200);

      // reuseExistingServer: true sees it up without spawning another
      const reuseTeardown = await startDeferredWebServers([{
        args: ['-e', 'process.exit(1)'],
        url,
        reuseExistingServer: true,
        timeout: 2000
      }]);
      await reuseTeardown?.();
      expect((await fetch(url)).status).toBe(200);

      // reuseExistingServer: false rejects the occupied port instead of silently adopting it
      await expect(startDeferredWebServers([{
        args: [RUN_WITH_PARENT, serverScript, String(port)],
        url,
        reuseExistingServer: false,
        timeout: 2000
      }])).rejects.toThrow(/already in use/);
    } finally {
      await teardown?.();
    }

    await expect(fetch(url)).rejects.toThrow();
  });

  it('rejects a port occupied by a 503 server and handles async spawn errors cleanly', async() => {
    const busy = http.createServer((_req, res) => {
      res.statusCode = 503;
      res.end('building');
    });
    await new Promise<void>((resolve, reject) => {
      busy.once('error', reject);
      busy.listen(0, '127.0.0.1', () => resolve());
    });
    const busyPort = (busy.address() as {port: number}).port;
    try {
      await expect(startDeferredWebServers([{
        args: ['-e', 'setInterval(() => {}, 10000)'],
        url: `http://127.0.0.1:${busyPort}/__e2e/ready`,
        reuseExistingServer: false,
        timeout: 2000
      }])).rejects.toThrow(/already in use/);
    } finally {
      await new Promise<void>((resolve, reject) => busy.close((err) => err ? reject(err) : resolve()));
    }

    const freePort = await getFreePort();
    await expect(startDeferredWebServers([{
      args: ['-e', 'process.exit(0)'],
      url: `http://127.0.0.1:${freePort}/health`,
      timeout: 2000
    }], path.join(makeTempDir('missing-cwd-'), 'does-not-exist'))).rejects.toThrow(/failed to start/);
  });
});

describe('e2e-static-server helpers', () => {
  it('hashes src, canary port, and e2eImport module list while ignoring non-import spec edits and unit tests', () => {
    const root = makeTempDir('e2e-hash-');
    fs.mkdirSync(path.join(root, 'src'), {recursive: true});
    fs.mkdirSync(path.join(root, 'e2e'), {recursive: true});
    fs.writeFileSync(path.join(root, 'src/a.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(root, 'src/b.ts'), 'export const b = 2;\n');
    fs.writeFileSync(path.join(root, 'e2e/sample.spec.ts'), `await window.e2eImport('/src/a.ts');\n`);

    expect(namedE2eModules(root)).toEqual(['/src/a.ts']);
    const base = computeE2eHash(root, '22995');

    // Editing a spec without changing e2eImport paths, adding a unit test / .d.scss.ts, or creating an empty .env.local keeps the cache hot
    fs.writeFileSync(path.join(root, 'e2e/sample.spec.ts'), `// comment\nawait window.e2eImport('/src/a.ts');\n`);
    fs.writeFileSync(path.join(root, 'src/foo.test.ts'), 'test();\n');
    fs.writeFileSync(path.join(root, 'src/bar.module.d.scss.ts'), 'declare const s: any;\n');
    fs.writeFileSync(path.join(root, '.env.local'), '\n');
    expect(computeE2eHash(root, '22995')).toBe(base);

    // Expanding a non-VITE_ variable referenced inside .env.local invalidates the hash
    fs.writeFileSync(path.join(root, '.env.local'), 'VITE_TEST_DC=$TEST_DC\n');
    expect(computeE2eHash(root, '22995', {TEST_DC: '1'})).not.toBe(computeE2eHash(root, '22995', {TEST_DC: ''}));
    fs.unlinkSync(path.join(root, '.env.local'));

    // Changing canary port, Vite env, sw.ts, src content, or adding a new e2eImport path invalidates the hash
    expect(computeE2eHash(root, '22996', {})).not.toBe(computeE2eHash(root, '22995', {}));
    expect(computeE2eHash(root, '22995', {VITE_NO_WORKER: '1'})).not.toBe(computeE2eHash(root, '22995', {}));
    const beforeSw = computeE2eHash(root, '22995', {});
    fs.writeFileSync(path.join(root, 'sw.ts'), 'export {};\n');
    const afterSw = computeE2eHash(root, '22995', {});
    expect(afterSw).not.toBe(beforeSw);
    fs.mkdirSync(path.join(root, 'node_modules/.pnpm'), {recursive: true});
    fs.writeFileSync(path.join(root, 'node_modules/.pnpm/lock.yaml'), 'lockfileVersion: 9.0\n');
    expect(computeE2eHash(root, '22995', {})).not.toBe(afterSw);
    fs.writeFileSync(path.join(root, 'e2e/sample.spec.ts'), `await window.e2eImport('/src/a.ts');\nawait window.e2eImport('/src/b.ts');\n`);
    const withB = computeE2eHash(root, '22995');
    expect(withB).not.toBe(base);
    fs.writeFileSync(path.join(root, 'src/a.ts'), 'export const a = 2;\n');
    expect(computeE2eHash(root, '22995')).not.toBe(withB);
  });

  it('prunes old builds while preserving keepHash, recent builds, and builds held by live PIDs', () => {
    const cacheRoot = makeTempDir('e2e-prune-');
    const makeBuild = (name: string, ageSec: number) => {
      const dir = path.join(cacheRoot, name);
      fs.mkdirSync(dir, {recursive: true});
      const marker = path.join(dir, '.ready');
      fs.writeFileSync(marker, `${name}\n`);
      const t = new Date(Date.now() - ageSec * 1000);
      fs.utimesSync(marker, t, t);
      return dir;
    };

    const current = makeBuild('aaaa', 1);
    const recent = makeBuild('bbbb', 10);
    const inUse = makeBuild('cccc', 100);
    fs.writeFileSync(path.join(inUse, `.pid-${process.pid}`), `${process.pid}\n`);
    const stale = makeBuild('dddd', 200);
    fs.writeFileSync(path.join(stale, '.pid-999999'), '999999\n');
    const deadStaging = path.join(cacheRoot, '.staging-eeee-999999');
    fs.mkdirSync(deadStaging, {recursive: true});

    pruneOldBuilds(cacheRoot, 'aaaa');

    expect(fs.existsSync(current)).toBe(true);
    expect(fs.existsSync(recent)).toBe(true);
    expect(fs.existsSync(inUse)).toBe(true);
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(deadStaging)).toBe(false);
  });
});
