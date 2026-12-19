// @vitest-environment node
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
// @ts-ignore — plain node helper
import {countFindings, evaluateGate, formatFindings, formatPostRunSummary, isTestPath, loadPriorRounds, parseNumstatZ, prepareSnapshotLinks, relocateTsBuildInfo} from '../../scripts/codex-review-history.mjs';
import {useTempDir} from './helpers/tempDir';

const SCRIPT = path.resolve(__dirname, '../../scripts/codex-review.sh');
const makeTempDir = useTempDir();

describe('codex-review-history helpers', () => {
  it('classifies test paths vs prod paths', () => {
    expect(isTestPath('src/tests/unreadReactionsCounter.test.ts')).toBe(true);
    expect(isTestPath('src/tests/helpers/reactions.ts')).toBe(true);
    expect(isTestPath('e2e/popupSandbox.spec.ts')).toBe(true);
    expect(isTestPath('src/components/foo/__tests__/bar.ts')).toBe(true);
    expect(isTestPath('src/lib/foo.spec.tsx')).toBe(true);
    expect(isTestPath('src/lib/appManagers/appMessagesManager.ts')).toBe(false);
    expect(isTestPath('scripts/codex-review.sh')).toBe(false);
  });

  it('parses git diff --numstat -z including renames and binaries', () => {
    const raw = [
      '63\t11\tsrc/lib/appManagers/appMessagesManager.ts',
      '37\t8\tsrc/lib/appManagers/appNotificationsManager.ts',
      '348\t3\tsrc/tests/unreadReactionsCounter.test.ts',
      '-\t-\tpublic/icon.png',
      '12\t4\t',
      'src/old name.ts',
      'src/new name.ts',
      ''
    ].join('\0');

    expect(parseNumstatZ(raw)).toEqual({
      files: [
        'src/lib/appManagers/appMessagesManager.ts',
        'src/lib/appManagers/appNotificationsManager.ts',
        'src/tests/unreadReactionsCounter.test.ts',
        'public/icon.png',
        'src/new name.ts',
        'src/old name.ts'
      ],
      prodFiles: [
        'src/lib/appManagers/appMessagesManager.ts',
        'src/lib/appManagers/appNotificationsManager.ts',
        'public/icon.png',
        'src/new name.ts',
        'src/old name.ts'
      ],
      prodAdded: 112,
      prodDeleted: 23,
      testAdded: 348,
      testDeleted: 3
    });
  });

  it('counts findings in both review and duplicate formats and ignores prose', () => {
    const md = [
      'Summary mentions [P2] in prose which must not count.',
      '',
      'Full review comments:',
      '- [P1] Broken test — path:1',
      '- [P2] Real bug — path:2',
      '  Body mentioning [P3] inline.',
      '1. **[P2] Duplicate helper** — path:3',
      '2. [P3] Minor nit — path:4'
    ].join('\n');

    const counts = countFindings(md);
    expect(counts).toEqual({total: 4, p0: 0, p1: 1, p2: 2, p3: 1});
    expect(formatFindings(counts)).toBe('4 findings (1 P1, 2 P2, 1 P3)');
    expect(formatFindings(countFindings('No issues found.'))).toBe('0 findings');
  });

  it('matches prior completed rounds on the same anchor and isolates disjoint changes', () => {
    const reviewsDir = makeTempDir('codex-hist-');
    const writeRound = (name: string, meta: object, status: string, md: string, dupStatus?: string, dupMd?: string) => {
      const dir = path.join(reviewsDir, name);
      fs.mkdirSync(dir, {recursive: true});
      fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
      if(status) fs.writeFileSync(path.join(dir, 'review.status'), status);
      if(md) fs.writeFileSync(path.join(dir, 'review.md'), md);
      if(dupStatus) fs.writeFileSync(path.join(dir, 'duplicates.status'), dupStatus);
      if(dupMd) fs.writeFileSync(path.join(dir, 'duplicates.md'), dupMd);
    };

    const anchor = 'a'.repeat(40);
    // Matching R1 (earlier createdAt despite higher pid-like suffix)
    writeRound(
      '20261218-100000-99',
      {anchor, createdAt: 1000, files: ['src/a.ts', 'src/tests/a.test.ts'], prodFiles: ['src/a.ts'], prodAdded: 100, prodDeleted: 10, testAdded: 50, testDeleted: 0},
      'ok\ngpt-6.3-astra\nxhigh\n',
      '- [P2] One\n- [P3] Two\n',
      'ok\ngpt-6.3-astra\nxhigh\n',
      '1. **[P2] Dup**\n'
    );
    // Later run created after currentMeta (excluded in summary)
    writeRound(
      '20261218-100000-100',
      {anchor, createdAt: 3000, files: ['src/a.ts'], prodFiles: ['src/a.ts'], prodAdded: 110, prodDeleted: 10, testAdded: 50, testDeleted: 0},
      'ok\ngpt-6.3-astra\nxhigh\n',
      '- [P2] Future\n'
    );
    // Disjoint change on the same anchor (another session in shared checkout)
    writeRound(
      '20261218-100500-2',
      {anchor, createdAt: 1500, files: ['src/b.ts', 'src/tests/a.test.ts'], prodFiles: ['src/b.ts'], prodAdded: 80, prodDeleted: 0, testAdded: 10, testDeleted: 0},
      'ok\ngpt-6.3-astra\nxhigh\n',
      '- [P2] Unrelated\n'
    );
    // Failed run on the same files (must be skipped)
    writeRound(
      '20261218-101000-3',
      {anchor, createdAt: 1600, files: ['src/a.ts'], prodFiles: ['src/a.ts'], prodAdded: 120, prodDeleted: 10, testAdded: 50, testDeleted: 0},
      'failed\ntimeout\n',
      ''
    );
    // Different anchor (must be skipped)
    writeRound(
      '20261218-101500-4',
      {anchor: 'b'.repeat(40), createdAt: 1700, files: ['src/a.ts'], prodFiles: ['src/a.ts'], prodAdded: 100, prodDeleted: 0, testAdded: 0, testDeleted: 0},
      'ok\ngpt-6.3-astra\nxhigh\n',
      '- [P2] Old base\n'
    );

    const prior = loadPriorRounds(
      reviewsDir,
      {anchor, createdAt: 2000, files: ['src/a.ts', 'src/extra.ts'], prodFiles: ['src/a.ts', 'src/extra.ts']},
      '20261218-102000-5'
    );
    expect(prior).toHaveLength(1);
    expect(prior[0].id).toBe('20261218-100000-99');
    expect(prior[0].findings.total).toBe(2);
    expect(prior[0].duplicates.total).toBe(1);
  });

  it('trips on prod diff bloat, non-convergence, and small/standard round caps', () => {
    const mkRound = (prodAdded: number, total: number, prodDeleted = 0) => ({
      prodAdded,
      prodDeleted,
      testAdded: 0,
      testDeleted: 0,
      findings: {total, p0: 0, p1: 0, p2: total, p3: 0}
    });

    // R1 never trips
    expect(evaluateGate([], {prodAdded: 500, prodDeleted: 0}).reasons).toEqual([]);

    // Small 5 -> 35 line fix does NOT trip bloat (delta 30 < 120)
    expect(evaluateGate([mkRound(5, 2)], {prodAdded: 35, prodDeleted: 0}).reasons).toEqual([]);

    // Small change +100 -> +172 (1.7x) allowed on R2, +100 -> +250 (2.5x, +150) trips on R3
    expect(evaluateGate([mkRound(100, 7)], {prodAdded: 172, prodDeleted: 20}).reasons).toEqual([]);
    const bloatGate = evaluateGate([mkRound(100, 7), mkRound(172, 7)], {prodAdded: 250, prodDeleted: 41});
    expect(bloatGate.reasons).toHaveLength(1);
    expect(bloatGate.reasons[0]).toContain('prod diff grew from +100 (R1) to +250 (2.5x, +150 lines)');

    // Small change <= 150 prod lines in R1 caps at 3 rounds (R4 trips)
    const smallCap = evaluateGate(
      [mkRound(100, 5), mkRound(110, 3), mkRound(115, 1)],
      {prodAdded: 118, prodDeleted: 10}
    );
    expect(smallCap.maxRounds).toBe(3);
    expect(smallCap.reasons.some((r: string) => r.includes('exceeds the 3-round cap'))).toBe(true);

    // Larger change (> 150 prod lines in R1) allows R4/R5 while converging, trips at R6
    const largeOk = evaluateGate(
      [mkRound(400, 10), mkRound(430, 6), mkRound(450, 3)],
      {prodAdded: 460, prodDeleted: 20}
    );
    expect(largeOk.maxRounds).toBe(5);
    expect(largeOk.reasons).toEqual([]);

    const largeCap = evaluateGate(
      [mkRound(400, 10), mkRound(430, 6), mkRound(450, 4), mkRound(460, 2), mkRound(465, 1)],
      {prodAdded: 470, prodDeleted: 20}
    );
    expect(largeCap.reasons.some((r: string) => r.includes('exceeds the 5-round cap'))).toBe(true);

    // Non-convergence over 3 completed rounds (plateau or rise) trips before R4
    const plateau = evaluateGate(
      [mkRound(400, 4), mkRound(420, 5), mkRound(440, 5)],
      {prodAdded: 450, prodDeleted: 0}
    );
    expect(plateau.reasons).toEqual(['findings did not fall over the last 3 rounds (4 -> 5 -> 5)']);

    // Deletion-only/test-only R1 (+0 prod) growing to >= +150 prod lines trips bloat
    const fromZero = evaluateGate([mkRound(0, 2, 10)], {prodAdded: 150, prodDeleted: 10});
    expect(fromZero.reasons).toEqual(['prod diff grew from +0 (R1) to +150 (from +0, +150 lines)']);

    // Post-run summary format
    const summary = formatPostRunSummary(
      [mkRound(100, 7), mkRound(172, 6)],
      {prodAdded: 250, prodDeleted: 41, testAdded: 669, testDeleted: 44},
      {total: 5, p0: 0, p1: 0, p2: 4, p3: 1},
      null
    );
    expect(summary).toBe('Review trend: R1(7) -> R2(6) -> R3(5) | prod +100 -> +250 (2.5x) | R3: 5 findings (4 P2, 1 P3)');
  });
});

describe('codex-review.sh review gate integration', () => {
  const makeLines = (n: number, prefix = 'x') => Array.from({length: n}, (_, i) => `export const ${prefix}${i} = ${i};`).join('\n') + '\n';

  function setupFakeRepo() {
    const repo = makeTempDir('codex-repo-');
    const fakeBin = makeTempDir('codex-bin-');
    const codexHome = makeTempDir('codex-home-');
    const callsLog = path.join(fakeBin, 'calls.log');

    execFileSync('git', ['init', '-b', 'master'], {cwd: repo, stdio: 'ignore'});
    execFileSync('git', ['config', 'user.name', 'Test'], {cwd: repo});
    execFileSync('git', ['config', 'user.email', 'test@example.com'], {cwd: repo});
    fs.mkdirSync(path.join(repo, 'src'), {recursive: true});
    fs.writeFileSync(path.join(repo, 'src/a.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(repo, 'src/b.ts'), 'export const b = 1;\n');
    fs.writeFileSync(path.join(repo, 'src/langPackLocalVersion.example.ts'), 'export default 0;\n');
    execFileSync('git', ['add', '.'], {cwd: repo});
    execFileSync('git', ['commit', '-m', 'init'], {cwd: repo, stdio: 'ignore'});

    const stubCodex = path.join(fakeBin, 'codex');
    fs.writeFileSync(stubCodex, [
      '#!/bin/bash',
      'if [ "${1:-}" = "login" ]; then exit 0; fi',
      'out=""',
      'effort=""',
      'pass="duplicates"',
      'while [ $# -gt 0 ]; do',
      '  if [ "$1" = "-o" ]; then out="$2"; shift 2; continue; fi',
      '  if [ "$1" = "-c" ] && [[ "$2" == model_reasoning_effort=* ]]; then effort="${2#model_reasoning_effort=}"; shift 2; continue; fi',
      '  if [ "$1" = "review" ]; then pass="review"; fi',
      '  shift',
      'done',
      'ts_seeded=0; [ -f "${TMPDIR:-}/tsbuildinfo" ] && ts_seeded=1',
      'tree_seeded=0; [ -n "${CODEX_REVIEW_TREE:-}" ] && [ -d "${TMPDIR:-}/tree" ] && [ "${CODEX_REVIEW_TREE}" = "${TMPDIR}/tree" ] && tree_seeded=1',
      'pub_state="none"',
      'if [ -L "${TMPDIR:-}/tree/public" ]; then pub_state="link"; elif [ -d "${TMPDIR:-}/tree/public" ]; then pub_state="dir:$(cat "${TMPDIR:-}/tree/public/manifest.txt" 2>/dev/null || true)"; fi',
      `echo "\${pass}:\${effort//\\"/}:\${ts_seeded}:\${tree_seeded}:\${pub_state}" >> "${callsLog}"`,
      'printf "%s\\n" "- [P2] Synthetic finding — src/a.ts:1" > "$out"',
      'echo \'{"type":"turn.completed"}\'',
      'exit 0'
    ].join('\n'), {mode: 0o755});

    const runReview = (args: string[], extraEnv: Record<string, string> = {}) => {
      const env: Record<string, string | undefined> = {
        ...process.env,
        PATH: `${fakeBin}:${process.env.PATH}`,
        CODEX_HOME: codexHome,
        CODEX_REVIEW_MODELS: 'stub-model',
        ...extraEnv
      };
      // Isolate effort-default assertions from any caller-exported overrides unless explicitly supplied in extraEnv.
      for(const key of ['CODEX_REVIEW_EFFORT', 'CODEX_REVIEW_FOLLOWUP_EFFORT', 'CODEX_REVIEW_DUPS_EFFORT']) {
        if(!(key in extraEnv)) delete env[key];
      }
      return spawnSync('bash', [SCRIPT, ...args], {
        cwd: repo,
        encoding: 'utf8',
        env
      });
    };

    const readCalls = () => fs.existsSync(callsLog) ? fs.readFileSync(callsLog, 'utf8').trim().split('\n').filter(Boolean) : [];
    const callCount = () => readCalls().length;

    return {repo, callCount, readCalls, runReview};
  }

  it('blocks bloated round 2 with exit 5, allows override with --continue, and isolates disjoint paths', () => {
    const {repo, callCount, runReview} = setupFakeRepo();

    // R1: +100 prod lines in src/a.ts
    fs.writeFileSync(path.join(repo, 'src/a.ts'), makeLines(100));
    const r1 = runReview(['--no-duplicates', '--about', 'test fix', '--paths', 'src/a.ts']);
    expect(r1.status).toBe(0);
    expect(r1.stdout).toContain('Review summary (R1): prod +100/-1, tests +0/-0 -> 1 finding (1 P2)');

    // R2: bloat src/a.ts to +250 lines -> gate stops with exit 5 without invoking codex
    fs.writeFileSync(path.join(repo, 'src/a.ts'), makeLines(250));
    const r2Blocked = runReview(['--no-duplicates', '--about', 'test fix', '--paths', 'src/a.ts']);
    expect(r2Blocked.status).toBe(5);
    expect(r2Blocked.stderr).toContain('STOP (review gate)');
    expect(r2Blocked.stderr).toContain('prod diff grew from +100 (R1) to +250 (2.5x, +150 lines)');
    expect(callCount()).toBe(1);
    // Unused output dir was cleaned up on exit 5
    expect(fs.readdirSync(path.join(repo, 'tmp/codex-review'))).toHaveLength(1);

    // Disjoint change on src/b.ts starts cleanly at R1 (not affected by src/a.ts)
    fs.writeFileSync(path.join(repo, 'src/b.ts'), makeLines(20));
    const disjoint = runReview(['--no-duplicates', '--about', 'other task', '--paths', 'src/b.ts']);
    expect(disjoint.status).toBe(0);
    expect(disjoint.stdout).toContain('Review summary (R1): prod +20/-1, tests +0/-0 -> 1 finding (1 P2)');

    // Explicit --continue lets R2 run and prints the trend
    const r2Allowed = runReview(['--no-duplicates', '--continue', '--about', 'test fix', '--paths', 'src/a.ts']);
    expect(r2Allowed.status).toBe(0);
    expect(r2Allowed.stderr).toContain('review gate overridden (--continue)');
    expect(r2Allowed.stdout).toContain('Review trend: R1(1) -> R2(1) | prod +100 -> +250 (2.5x)');
  });

  it('runs duplicates on R1 with high effort, skips them on R2+ with high follow-up effort, honours overrides, and seeds tsbuildinfo', () => {
    const {repo, callCount, readCalls, runReview} = setupFakeRepo();
    fs.mkdirSync(path.join(repo, 'tmp'), {recursive: true});
    fs.writeFileSync(path.join(repo, 'tmp/.tsbuildinfo'), JSON.stringify({
      version: '7.0.2',
      fileNames: ['lib.es5.d.ts', '../src/a.ts'],
      options: {tsBuildInfoFile: './.tsbuildinfo'}
    }));

    // R1 without flags: runs review (xhigh + seeded tsbuildinfo + pre-extracted tree) and duplicates (high)
    fs.writeFileSync(path.join(repo, 'src/a.ts'), makeLines(20, 'y'));
    const r1 = runReview(['--about', 'small fix', '--paths', 'src/a.ts']);
    expect(r1.status).toBe(0);
    expect(callCount()).toBe(2);
    expect(readCalls().sort()).toEqual(['duplicates:high:0:0:none', 'review:xhigh:1:1:none']);

    // R2 without flags: skips duplicates automatically and runs review at high effort
    fs.writeFileSync(path.join(repo, 'src/a.ts'), makeLines(25, 'y'));
    const r2 = runReview(['--about', 'small fix', '--paths', 'src/a.ts']);
    expect(r2.status).toBe(0);
    expect(r2.stderr).toContain('round 2 (>1): skipping duplicates pass');
    expect(callCount()).toBe(3);
    expect(readCalls().slice(2)).toEqual(['review:high:1:1:none']);

    // R3 with explicit --duplicates and CODEX_REVIEW_EFFORT override: runs both passes at the overridden effort
    fs.writeFileSync(path.join(repo, 'src/a.ts'), makeLines(26, 'y'));
    const r3 = runReview(['--duplicates', '--about', 'small fix', '--paths', 'src/a.ts'], {CODEX_REVIEW_EFFORT: 'medium'});
    expect(r3.status).toBe(0);
    expect(r3.stderr).not.toContain('skipping duplicates pass');
    expect(callCount()).toBe(5);
    expect(readCalls().slice(3).sort()).toEqual(['duplicates:medium:0:0:none', 'review:medium:1:1:none']);

    // --uncommitted uses the dedicated checkout directly (no snapshot tree extraction needed)
    execFileSync('git', ['checkout', '--', 'src/a.ts'], {cwd: repo});
    fs.writeFileSync(path.join(repo, 'src/b.ts'), makeLines(15, 'z'));
    const rUncommitted = runReview(['--no-duplicates', '--about', 'uncommitted', '--uncommitted']);
    expect(rUncommitted.status).toBe(0);
    expect(readCalls().slice(5)).toEqual(['review:xhigh:1:0:none']);

    // Local edits under public/ must prevent symlinking the dirty checkout's public/ into a --paths snapshot
    fs.mkdirSync(path.join(repo, 'public'), {recursive: true});
    fs.writeFileSync(path.join(repo, 'public/manifest.txt'), 'committed');
    execFileSync('git', ['add', 'public/manifest.txt'], {cwd: repo});
    execFileSync('git', ['commit', '-m', 'add public'], {cwd: repo, stdio: 'ignore'});

    fs.writeFileSync(path.join(repo, 'src/a.ts'), makeLines(10, 'p'));
    const rCleanPub = runReview(['--no-duplicates', '--about', 'clean pub', '--paths', 'src/a.ts']);
    expect(rCleanPub.status).toBe(0);
    expect(readCalls().slice(6)).toEqual(['review:xhigh:1:1:link']);

    fs.writeFileSync(path.join(repo, 'public/manifest.txt'), 'dirty-local');
    const rDirtyPub = runReview(['--no-duplicates', '--about', 'dirty pub', '--paths', 'src/a.ts']);
    expect(rDirtyPub.status).toBe(0);
    expect(readCalls().slice(7)).toEqual(['review:high:1:1:dir:committed']);
  });
});

describe('relocateTsBuildInfo and prepareSnapshotLinks', () => {
  it('rewrites relative paths for both TS 7 top-level and classic program layouts and fails closed on invalid input', () => {
    const root = makeTempDir('tsbuildinfo-reloc-');
    const srcDir = path.join(root, 'repo/tmp');
    const dstDir = path.join(root, 'cache/pass');
    fs.mkdirSync(srcDir, {recursive: true});
    fs.mkdirSync(dstDir, {recursive: true});

    const src = path.join(srcDir, '.tsbuildinfo');
    const dst = path.join(dstDir, 'tsbuildinfo');
    fs.writeFileSync(src, JSON.stringify({
      version: '7.0.2',
      fileNames: ['lib.es5.d.ts', '../src/index.ts', '../node_modules/pkg/index.d.ts', '../public/sw.js'],
      packageJsons: ['../node_modules/pkg/package.json'],
      options: {tsBuildInfoFile: './.tsbuildinfo', rootDir: '../src'},
      program: {
        fileNames: ['../src/old.ts'],
        options: {tsBuildInfoFile: './.tsbuildinfo'}
      }
    }));

    expect(relocateTsBuildInfo(src, dst)).toBe(true);
    const out = JSON.parse(fs.readFileSync(dst, 'utf8'));
    expect(out.fileNames).toEqual(['lib.es5.d.ts', '../../repo/src/index.ts', '../../repo/node_modules/pkg/index.d.ts', '../../repo/public/sw.js']);
    expect(out.packageJsons).toEqual(['../../repo/node_modules/pkg/package.json']);
    expect(out.options.tsBuildInfoFile).toBe('./tsbuildinfo');
    expect(out.options.rootDir).toBe('../../repo/src');
    expect(out.program.fileNames).toEqual(['../../repo/src/old.ts']);
    expect(out.program.options.tsBuildInfoFile).toBe('./tsbuildinfo');

    // Snapshot root remapping maps source files into treeDir while keeping symlinked node_modules/public on srcRoot.
    const treeDst = path.join(dstDir, 'tsbuildinfo-tree');
    expect(relocateTsBuildInfo(src, treeDst, path.join(root, 'repo'), path.join(dstDir, 'tree'))).toBe(true);
    const treeOut = JSON.parse(fs.readFileSync(treeDst, 'utf8'));
    expect(treeOut.fileNames).toEqual([
      'lib.es5.d.ts',
      './tree/src/index.ts',
      '../../repo/node_modules/pkg/index.d.ts',
      '../../repo/public/sw.js'
    ]);
    expect(treeOut.packageJsons).toEqual(['../../repo/node_modules/pkg/package.json']);
    expect(treeOut.options.rootDir).toBe('./tree/src');

    expect(relocateTsBuildInfo(path.join(root, 'missing'), dst)).toBe(false);
    const bad = path.join(srcDir, 'bad.json');
    fs.writeFileSync(bad, '{not json');
    expect(relocateTsBuildInfo(bad, dst)).toBe(false);
  });

  it('links heavy dirs and copies only fresh, matching generated files without following symlinked parents', () => {
    const base = makeTempDir('snapshot-links-');
    const rootDir = path.join(base, 'repo');
    const treeDir = path.join(base, 'tree');
    const escapeDir = path.join(base, 'outside');
    fs.mkdirSync(path.join(rootDir, 'node_modules/pkg'), {recursive: true});
    fs.mkdirSync(path.join(rootDir, 'public'), {recursive: true});
    fs.mkdirSync(path.join(rootDir, 'src/a'), {recursive: true});
    fs.mkdirSync(path.join(rootDir, 'src/sym'), {recursive: true});
    fs.mkdirSync(path.join(treeDir, 'src/a'), {recursive: true});
    fs.mkdirSync(escapeDir, {recursive: true});
    fs.symlinkSync(escapeDir, path.join(treeDir, 'src/sym'));

    const oldTime = new Date(Date.now() - 10_000);
    const freshDtsTime = new Date(Date.now() - 5_000);
    const staleScssTime = new Date(Date.now() + 5_000);
    const writeTimed = (filePath: string, content: string, time: Date) => {
      fs.writeFileSync(filePath, content);
      fs.utimesSync(filePath, time, time);
    };

    fs.writeFileSync(path.join(rootDir, '.env.local'), 'VITE_TEST=1\n');
    fs.writeFileSync(path.join(rootDir, 'src/langPackLocalVersion.ts'), 'export default 7;\n');

    // Fresh unchanged module + matching partial: .d.scss.ts should be copied
    writeTimed(path.join(rootDir, 'src/a/_p.scss'), '$x: 1;\n', oldTime);
    writeTimed(path.join(treeDir, 'src/a/_p.scss'), '$x: 1;\n', oldTime);
    writeTimed(path.join(rootDir, 'src/a/same.module.scss'), '@use "p" as *;\n.box { color: red; }\n', oldTime);
    writeTimed(path.join(rootDir, 'src/a/same.module.d.scss.ts'), 'declare const s: { readonly box: string }; export default s;\n', freshDtsTime);
    writeTimed(path.join(treeDir, 'src/a/same.module.scss'), '@use "p" as *;\n.box { color: red; }\n', oldTime);

    // Module matches host, but imported partial differs in snapshot: must NOT copy
    writeTimed(path.join(rootDir, 'src/a/_diff.scss'), '$y: 1;\n', oldTime);
    writeTimed(path.join(treeDir, 'src/a/_diff.scss'), '$y: 2;\n', oldTime);
    writeTimed(path.join(rootDir, 'src/a/partialDiff.module.scss'), '@use "diff" as *;\n.box { color: red; }\n', oldTime);
    writeTimed(path.join(rootDir, 'src/a/partialDiff.module.d.scss.ts'), 'declare const s: { readonly box: string }; export default s;\n', freshDtsTime);
    writeTimed(path.join(treeDir, 'src/a/partialDiff.module.scss'), '@use "diff" as *;\n.box { color: red; }\n', oldTime);

    // Module matches host, but host .d.scss.ts is stale relative to host .module.scss: must NOT copy
    writeTimed(path.join(rootDir, 'src/a/staleHost.module.scss'), '.box { color: red; }\n', staleScssTime);
    writeTimed(path.join(rootDir, 'src/a/staleHost.module.d.scss.ts'), 'declare const s: { readonly old: string }; export default s;\n', freshDtsTime);
    writeTimed(path.join(treeDir, 'src/a/staleHost.module.scss'), '.box { color: red; }\n', staleScssTime);

    // Changed .module.scss in snapshot: must NOT copy
    writeTimed(path.join(rootDir, 'src/a/changed.module.scss'), '.old { color: red; }\n', oldTime);
    writeTimed(path.join(rootDir, 'src/a/changed.module.d.scss.ts'), 'declare const s: { readonly old: string }; export default s;\n', freshDtsTime);
    writeTimed(path.join(treeDir, 'src/a/changed.module.scss'), '.new { color: blue; }\n', oldTime);

    // Deleted .module.scss in snapshot: must NOT copy
    writeTimed(path.join(rootDir, 'src/a/deleted.module.scss'), '.gone { color: red; }\n', oldTime);
    writeTimed(path.join(rootDir, 'src/a/deleted.module.d.scss.ts'), 'declare const s: { readonly gone: string }; export default s;\n', freshDtsTime);

    // Snapshot adds a higher-priority partial shadowing the host's index partial: must NOT copy
    fs.mkdirSync(path.join(rootDir, 'src/a/styles'), {recursive: true});
    fs.mkdirSync(path.join(treeDir, 'src/a/styles'), {recursive: true});
    writeTimed(path.join(rootDir, 'src/a/styles/_index.scss'), '.fromIdx { color: red; }\n', oldTime);
    writeTimed(path.join(treeDir, 'src/a/styles/_index.scss'), '.fromIdx { color: red; }\n', oldTime);
    writeTimed(path.join(treeDir, 'src/a/_styles.scss'), '.fromShadow { color: green; }\n', oldTime);
    writeTimed(path.join(rootDir, 'src/a/shadow.module.scss'), '@use "styles" as *;\n', oldTime);
    writeTimed(path.join(rootDir, 'src/a/shadow.module.d.scss.ts'), 'declare const s: { readonly fromIdx: string }; export default s;\n', freshDtsTime);
    writeTimed(path.join(treeDir, 'src/a/shadow.module.scss'), '@use "styles" as *;\n', oldTime);

    // Symlinked parent dir in snapshot: must NEVER write through it outside treeDir
    writeTimed(path.join(rootDir, 'src/sym/trap.module.scss'), '.t { color: red; }\n', oldTime);
    writeTimed(path.join(rootDir, 'src/sym/trap.module.d.scss.ts'), 'declare const s: { readonly t: string }; export default s;\n', freshDtsTime);
    writeTimed(path.join(escapeDir, 'trap.module.scss'), '.t { color: red; }\n', oldTime);

    // Backdate fixture directories so freshly created sibling files do not look like post-declaration deletions.
    fs.utimesSync(path.join(rootDir, 'src/a'), oldTime, oldTime);
    fs.utimesSync(path.join(rootDir, 'src/a/styles'), oldTime, oldTime);

    prepareSnapshotLinks(rootDir, treeDir, {linkPublic: false});

    expect(fs.lstatSync(path.join(treeDir, 'node_modules')).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(path.join(treeDir, 'public'))).toBe(false);
    expect(fs.lstatSync(path.join(treeDir, '.env.local')).isFile()).toBe(true);
    expect(fs.lstatSync(path.join(treeDir, 'src/langPackLocalVersion.ts')).isFile()).toBe(true);
    expect(fs.lstatSync(path.join(treeDir, 'src/a/same.module.d.scss.ts')).isFile()).toBe(true);
    expect(fs.existsSync(path.join(treeDir, 'src/a/partialDiff.module.d.scss.ts'))).toBe(false);
    expect(fs.existsSync(path.join(treeDir, 'src/a/staleHost.module.d.scss.ts'))).toBe(false);
    expect(fs.existsSync(path.join(treeDir, 'src/a/changed.module.d.scss.ts'))).toBe(false);
    expect(fs.existsSync(path.join(treeDir, 'src/a/deleted.module.d.scss.ts'))).toBe(false);
    expect(fs.existsSync(path.join(treeDir, 'src/a/shadow.module.d.scss.ts'))).toBe(false);
    expect(fs.existsSync(path.join(escapeDir, 'trap.module.d.scss.ts'))).toBe(false);
  });

  it('keeps review-history CLI runnable without node_modules installed', () => {
    const bare = makeTempDir('bare-scripts-');
    fs.mkdirSync(path.join(bare, 'scripts'), {recursive: true});
    fs.copyFileSync(path.resolve(__dirname, '../../scripts/codex-review-history.mjs'), path.join(bare, 'scripts/codex-review-history.mjs'));
    fs.copyFileSync(path.resolve(__dirname, '../../scss-types.js'), path.join(bare, 'scss-types.js'));

    const res = spawnSync(process.execPath, [path.join(bare, 'scripts/codex-review-history.mjs'), 'summary', bare, bare], {
      cwd: bare,
      encoding: 'utf8'
    });
    expect(res.status).toBe(0);
  });
});
