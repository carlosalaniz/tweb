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
// @ts-ignore — plain node helper
import {acquireDirLock, tryAcquireDirLock} from '../../scripts/lock-utils.mjs';
// @ts-ignore — plain CJS helper
import scssTypes from '../../scss-types.js';
import {processAlive} from '../../scripts/preview-dist';
import {startDeferredWebServers} from '../../scripts/testQueue';
import {useTempDir} from './helpers/tempDir';
import writeAtomic from './helpers/writeAtomic';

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

describe('scss-types incremental mtime filter', () => {
  it('compiles only missing/stale modules, tracks transitive @use partials, and removes orphan declarations', () => {
    const root = makeTempDir('scss-types-');
    const srcDir = path.join(root, 'src');
    const stylesDir = path.join(srcDir, 'styles');
    fs.mkdirSync(stylesDir, {recursive: true});

    const basePartial = path.join(stylesDir, '_base.scss');
    const midPartial = path.join(stylesDir, '_mid.scss');
    const depModule = path.join(srcDir, 'dep.module.scss');
    const soloModule = path.join(srcDir, 'solo.module.scss');
    const depDts = path.join(srcDir, 'dep.module.d.scss.ts');
    const soloDts = path.join(srcDir, 'solo.module.d.scss.ts');
    const orphanDts = path.join(srcDir, 'removed.module.d.scss.ts');

    fs.writeFileSync(basePartial, '$c: red;\n');
    fs.writeFileSync(midPartial, '@use "base" as *;\n@mixin paint { color: $c; }\n');
    fs.writeFileSync(depModule, '@use "./styles/mid" as *;\n.card { @include paint; }\n');
    fs.writeFileSync(soloModule, '.pill { display: flex; }\n');
    fs.writeFileSync(orphanDts, 'declare const s: {}; export default s;\n');

    // Initial run compiles both modules and cleans the orphan declaration
    expect(scssTypes.generateScssTypes({rootDir: root})).toEqual({compiled: 2, removed: 1});
    expect(fs.existsSync(orphanDts)).toBe(false);
    expect(fs.readFileSync(depDts, 'utf8')).toContain('\'card\'');
    expect(fs.readFileSync(soloDts, 'utf8')).toContain('\'pill\'');

    // Warm run skips Sass completely
    expect(scssTypes.findStaleModuleScss(root).stale).toEqual([]);
    expect(scssTypes.generateScssTypes({rootDir: root})).toEqual({compiled: 0, removed: 0});

    // Updating a transitive partial marks ONLY the dependent module stale
    const future = new Date(Date.now() + 5_000);
    fs.utimesSync(basePartial, future, future);
    expect(scssTypes.findStaleModuleScss(root).stale).toEqual([depModule]);

    // Updating a module directly marks ONLY that module stale and updates its exported types
    const past = new Date(Date.now() - 10_000);
    fs.utimesSync(basePartial, past, past);
    fs.writeFileSync(soloModule, '.pill { display: flex; }\n.badge { color: blue; }\n');
    const newer = new Date(Date.now() + 10_000);
    fs.utimesSync(soloModule, newer, newer);
    expect(scssTypes.findStaleModuleScss(root).stale).toEqual([soloModule]);
    expect(scssTypes.generateScssTypes({rootDir: root})).toEqual({compiled: 1, removed: 0});
    expect(fs.readFileSync(soloDts, 'utf8')).toContain('\'badge\'');

    // Deleting an imported partial marks ONLY the dependent module stale even on an otherwise warm tree
    const oldDts = new Date(Date.now() - 2_000);
    fs.utimesSync(depModule, past, past);
    fs.utimesSync(soloModule, past, past);
    fs.utimesSync(midPartial, past, past);
    fs.utimesSync(stylesDir, past, past);
    fs.utimesSync(depDts, oldDts, oldDts);
    fs.utimesSync(soloDts, oldDts, oldDts);

    // Equal timestamps between source and declaration are treated conservatively as stale
    fs.utimesSync(soloModule, oldDts, oldDts);
    expect(scssTypes.findStaleModuleScss(root).stale).toEqual([soloModule]);
    fs.utimesSync(soloModule, past, past);

    fs.unlinkSync(basePartial);
    expect(scssTypes.findStaleModuleScss(root).stale).toEqual([depModule]);

    // Deleting a higher-priority shadowing partial invalidates the module even when the fallback predates its .d.scss.ts
    const shadowDir = path.join(srcDir, 'shadow');
    fs.mkdirSync(path.join(shadowDir, 'theme'), {recursive: true});
    const fallbackIdx = path.join(shadowDir, 'theme', '_index.scss');
    const shadowPartial = path.join(shadowDir, '_theme.scss');
    const shadowMod = path.join(shadowDir, 'view.module.scss');
    const shadowDts = path.join(shadowDir, 'view.module.d.scss.ts');
    fs.writeFileSync(fallbackIdx, '.fallback { color: gray; }\n');
    fs.writeFileSync(shadowPartial, '.shadow { color: green; }\n');
    fs.writeFileSync(shadowMod, '@use "theme" as *;\n');
    fs.utimesSync(fallbackIdx, past, past);
    fs.utimesSync(shadowPartial, past, past);
    fs.utimesSync(shadowMod, past, past);
    fs.writeFileSync(shadowDts, 'declare const s: { readonly shadow: string }; export default s;\n');
    fs.utimesSync(shadowDts, oldDts, oldDts);
    fs.utimesSync(shadowDir, past, past);
    expect(scssTypes.findStaleModuleScss(root).stale).toEqual([depModule]);

    fs.unlinkSync(shadowPartial);
    expect(scssTypes.findStaleModuleScss(root).stale).toContain(shadowMod);

    // Legacy `@import`, indented `.sass` dependencies, and local `@use "*.css"` conservatively
    // mark dependent modules stale so Dart Sass handles their resolution rules.
    const edgeDir = path.join(srcDir, 'edge');
    fs.mkdirSync(path.join(edgeDir, 'kit'), {recursive: true});
    const impMod = path.join(edgeDir, 'imp.module.scss');
    const impDts = path.join(edgeDir, 'imp.module.d.scss.ts');
    const sassMod = path.join(edgeDir, 'kit.module.scss');
    const sassDts = path.join(edgeDir, 'kit.module.d.scss.ts');
    const cssMod = path.join(edgeDir, 'css.module.scss');
    const cssDts = path.join(edgeDir, 'css.module.d.scss.ts');
    fs.writeFileSync(path.join(edgeDir, 'theme.scss'), '.reg { color: red; }\n');
    fs.writeFileSync(path.join(edgeDir, '_theme.import.scss'), '.impOnly { color: blue; }\n');
    fs.writeFileSync(path.join(edgeDir, 'kit', '_index.scss'), '.fromIdx { color: gray; }\n');
    fs.writeFileSync(path.join(edgeDir, 'kit.sass'), '.fromSass\n  color: green\n');
    fs.writeFileSync(path.join(edgeDir, 'extra.css'), '.fromCss { color: purple; }\n');
    fs.writeFileSync(impMod, '@import "theme.scss";\n');
    fs.writeFileSync(sassMod, '@use "kit" as *;\n');
    fs.writeFileSync(cssMod, '@use "extra.css" as *;\n');
    for(const f of [impMod, sassMod, cssMod]) fs.utimesSync(f, past, past);
    for(const f of [impDts, sassDts, cssDts]) {
      fs.writeFileSync(f, 'declare const s: {}; export default s;\n');
      fs.utimesSync(f, oldDts, oldDts);
    }
    fs.utimesSync(edgeDir, past, past);
    fs.utimesSync(path.join(edgeDir, 'kit'), past, past);
    fs.utimesSync(path.join(edgeDir, 'extra.css'), future, future);
    const edgeStale = scssTypes.findStaleModuleScss(root).stale;
    expect(edgeStale).toContain(impMod);
    expect(edgeStale).toContain(sassMod);
    expect(edgeStale).toContain(cssMod);
  });
});

describe('lock-utils and writeAtomic', () => {
  it('enforces mutual exclusion, waits with acquireDirLock, and breaks locks held by dead PIDs', async() => {
    const dir = makeTempDir('dir-lock-');
    const lockPath = path.join(dir, 'mint.lock');

    const release = tryAcquireDirLock(lockPath);
    expect(typeof release).toBe('function');
    expect(tryAcquireDirLock(lockPath)).toBeUndefined();
    await expect(acquireDirLock(lockPath, {waitMs: 40, pollMs: 10, label: 'test lock'})).rejects.toThrow(/timed out waiting for test lock/);

    setTimeout(() => release!(), 30);
    const acquired = await acquireDirLock(lockPath, {waitMs: 500, pollMs: 10, label: 'test lock'});
    acquired();
    expect(fs.existsSync(lockPath)).toBe(false);

    // Dead PID lock is recovered automatically
    fs.mkdirSync(lockPath);
    fs.writeFileSync(path.join(lockPath, 'pid'), '999999');
    const recovered = tryAcquireDirLock(lockPath);
    expect(typeof recovered).toBe('function');
    recovered!();
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it('publishes owner-only files atomically when mode is specified', () => {
    const dir = makeTempDir('write-atomic-');
    const target = path.join(dir, 'seed.json');
    fs.writeFileSync(target, '{"old":true}', {mode: 0o644});
    writeAtomic(target, '{"fresh":true}', {tmpPath: `${target}.tmp.${process.pid}`, mode: 0o600});
    expect(fs.readFileSync(target, 'utf8')).toBe('{"fresh":true}');
    expect(fs.statSync(target).mode & 0o777).toBe(0o600);
    expect(fs.existsSync(`${target}.tmp.${process.pid}`)).toBe(false);
  });
});
