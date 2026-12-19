import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const {MODULE_DTS_SUFFIX, MODULE_SCSS_SUFFIX, findStaleModuleScss} = require('../scss-types.js');

const TEST_PATH_RE = /^(?:src\/tests\/|e2e\/)|(?:^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const FINDING_RE = /^(?:\s*[-*]\s+|\s*\d+\.\s+)(?:\*\*)?\[(P[0-3])\](?:\*\*)?/gm;
const SNAPSHOT_LINKED_DIRS = ['node_modules', 'public'];

const SMALL_CHANGE_LINE_LIMIT = 150;
const SMALL_CHANGE_MAX_ROUNDS = 3;
const DEFAULT_MAX_ROUNDS = 5;
const BLOAT_RATIO = 2;
const BLOAT_MIN_DELTA = 120;
const BLOAT_FROM_ZERO_LIMIT = 150;
const PLATEAU_WINDOW = 3;

export function isTestPath(filePath) {
  return TEST_PATH_RE.test(filePath);
}

function isSmallDiff(meta) {
  return meta.prodAdded <= SMALL_CHANGE_LINE_LIMIT && meta.prodDeleted <= SMALL_CHANGE_LINE_LIMIT;
}

/** Parses `git diff --numstat -z` output (handles renames and special characters in paths). */
export function parseNumstatZ(raw) {
  const files = [];
  const prodFiles = [];
  let prodAdded = 0;
  let prodDeleted = 0;
  let testAdded = 0;
  let testDeleted = 0;

  const tokens = raw.split('\0');
  for(let i = 0; i < tokens.length; ++i) {
    const token = tokens[i];
    if(!token) continue;
    const parts = token.split('\t');
    if(parts.length < 3) continue;

    const added = parts[0] === '-' ? 0 : parseInt(parts[0], 10) || 0;
    const deleted = parts[1] === '-' ? 0 : parseInt(parts[1], 10) || 0;
    let filePath = parts.slice(2).join('\t');
    let oldPath = '';
    // With -z, renames/copies emit an empty path field followed by old\0new\0.
    if(!filePath) {
      oldPath = tokens[++i] || '';
      const newPath = tokens[++i] || '';
      filePath = newPath || oldPath;
    }
    if(!filePath) continue;

    files.push(filePath);
    if(oldPath && oldPath !== filePath) files.push(oldPath);
    if(isTestPath(filePath)) {
      testAdded += added;
      testDeleted += deleted;
    } else {
      prodFiles.push(filePath);
      if(oldPath && oldPath !== filePath && !isTestPath(oldPath)) prodFiles.push(oldPath);
      prodAdded += added;
      prodDeleted += deleted;
    }
  }

  return {files, prodFiles, prodAdded, prodDeleted, testAdded, testDeleted};
}

export function countFindings(markdown) {
  const counts = {total: 0, p0: 0, p1: 0, p2: 0, p3: 0};
  if(!markdown) return counts;
  FINDING_RE.lastIndex = 0;
  let match;
  while((match = FINDING_RE.exec(markdown)) !== null) {
    counts.total += 1;
    counts[match[1].toLowerCase()] += 1;
  }
  return counts;
}

export function formatFindings(counts) {
  if(!counts || counts.total === 0) return '0 findings';
  const parts = [];
  if(counts.p0) parts.push(`${counts.p0} P0`);
  if(counts.p1) parts.push(`${counts.p1} P1`);
  if(counts.p2) parts.push(`${counts.p2} P2`);
  if(counts.p3) parts.push(`${counts.p3} P3`);
  const noun = counts.total === 1 ? 'finding' : 'findings';
  return `${counts.total} ${noun} (${parts.join(', ')})`;
}

function overlaps(a, b) {
  if(!a?.length || !b?.length) return false;
  const set = new Set(b);
  return a.some((item) => set.has(item));
}

function sameReviewSeries(priorMeta, currentMeta) {
  if(!priorMeta || priorMeta.anchor !== currentMeta.anchor) return false;
  if(currentMeta.prodFiles?.length && priorMeta.prodFiles?.length) {
    return overlaps(priorMeta.prodFiles, currentMeta.prodFiles);
  }
  return overlaps(priorMeta.files, currentMeta.files);
}

function readStatusOk(filePath) {
  try {
    const firstLine = fs.readFileSync(filePath, 'utf8').split('\n')[0].trim();
    return firstLine === 'ok';
  } catch{
    return false;
  }
}

export function loadPriorRounds(reviewsDir, currentMeta, excludeDirName) {
  let entries;
  try {
    entries = fs.readdirSync(reviewsDir, {withFileTypes: true});
  } catch{
    return [];
  }

  const dirs = entries
  .filter((entry) => entry.isDirectory() && entry.name !== excludeDirName)
  .map((entry) => entry.name)
  .sort();

  const currentCreatedAt = currentMeta.createdAt;
  const rounds = [];
  for(const name of dirs) {
    const dir = path.join(reviewsDir, name);
    const metaPath = path.join(dir, 'meta.json');
    if(!fs.existsSync(metaPath) || !readStatusOk(path.join(dir, 'review.status'))) {
      continue;
    }

    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch{
      continue;
    }

    if(currentCreatedAt !== undefined && meta.createdAt !== undefined && meta.createdAt > currentCreatedAt) {
      continue;
    }
    if(!sameReviewSeries(meta, currentMeta)) continue;

    let reviewMd = '';
    try {
      reviewMd = fs.readFileSync(path.join(dir, 'review.md'), 'utf8');
    } catch{}

    let duplicates = null;
    if(readStatusOk(path.join(dir, 'duplicates.status'))) {
      try {
        duplicates = countFindings(fs.readFileSync(path.join(dir, 'duplicates.md'), 'utf8'));
      } catch{}
    }

    rounds.push({
      id: name,
      ...meta,
      findings: countFindings(reviewMd),
      duplicates
    });
  }

  rounds.sort((a, b) => {
    if(a.createdAt !== undefined && b.createdAt !== undefined && a.createdAt !== b.createdAt) {
      return a.createdAt - b.createdAt;
    }
    return a.id.localeCompare(b.id);
  });

  return rounds;
}

export function evaluateGate(priorRounds, currentMeta) {
  const round = priorRounds.length + 1;
  if(priorRounds.length === 0) {
    const isSmallChange = isSmallDiff(currentMeta);
    return {
      round,
      maxRounds: isSmallChange ? SMALL_CHANGE_MAX_ROUNDS : DEFAULT_MAX_ROUNDS,
      isSmallChange,
      r1: null,
      ratio: 1,
      reasons: []
    };
  }

  const r1 = priorRounds[0];
  const isSmallChange = isSmallDiff(r1);
  const maxRounds = isSmallChange ? SMALL_CHANGE_MAX_ROUNDS : DEFAULT_MAX_ROUNDS;
  const delta = currentMeta.prodAdded - r1.prodAdded;
  const ratio = r1.prodAdded > 0 ? currentMeta.prodAdded / r1.prodAdded : (currentMeta.prodAdded > 0 ? Infinity : 1);
  const reasons = [];

  if(
    (r1.prodAdded > 0 && currentMeta.prodAdded >= r1.prodAdded * BLOAT_RATIO && delta >= BLOAT_MIN_DELTA) ||
    (r1.prodAdded === 0 && currentMeta.prodAdded >= BLOAT_FROM_ZERO_LIMIT)
  ) {
    const ratioLabel = Number.isFinite(ratio) ? `${ratio.toFixed(1)}x` : 'from +0';
    reasons.push(`prod diff grew from +${r1.prodAdded} (R1) to +${currentMeta.prodAdded} (${ratioLabel}, +${delta} lines)`);
  }

  if(priorRounds.length >= PLATEAU_WINDOW) {
    const tail = priorRounds.slice(-PLATEAU_WINDOW);
    if(tail.every((r) => r.findings.total > 0) && tail[tail.length - 1].findings.total >= tail[0].findings.total) {
      const seq = tail.map((r) => r.findings.total).join(' -> ');
      reasons.push(`findings did not fall over the last ${PLATEAU_WINDOW} rounds (${seq})`);
    }
  }

  if(round > maxRounds) {
    const scope = isSmallChange ? `small change <=${SMALL_CHANGE_LINE_LIMIT} prod lines in R1` : 'standard cap';
    reasons.push(`round ${round} exceeds the ${maxRounds}-round cap (${scope})`);
  }

  return {round, maxRounds, isSmallChange, r1, ratio, reasons};
}

export function formatDiffCounts(meta) {
  return `prod +${meta.prodAdded}/-${meta.prodDeleted}, tests +${meta.testAdded}/-${meta.testDeleted}`;
}

export function formatTrendTable(priorRounds, currentMeta, gate) {
  const anchorShort = currentMeta.anchor.slice(0, 9);
  const lines = [`[codex-review] round ${gate.round} on ${anchorShort} (${priorRounds.length} prior):`];
  for(let i = 0; i < priorRounds.length; ++i) {
    const r = priorRounds[i];
    const dup = r.duplicates?.total ? ` + ${r.duplicates.total} dup` : '';
    lines.push(`  R${i + 1}: ${formatDiffCounts(r)} -> ${formatFindings(r.findings)}${dup}`);
  }
  const growth = gate.r1 && gate.r1.prodAdded > 0 && currentMeta.prodAdded !== gate.r1.prodAdded ?
    ` (${(currentMeta.prodAdded / gate.r1.prodAdded).toFixed(1)}x of R1 prod)` :
    '';
  lines.push(`  R${gate.round}: ${formatDiffCounts(currentMeta)}${growth}`);
  return lines.join('\n');
}

export function formatPostRunSummary(priorRounds, currentMeta, currentFindings, currentDuplicates) {
  const round = priorRounds.length + 1;
  const dup = currentDuplicates?.total ? ` + ${currentDuplicates.total} dup` : '';
  if(priorRounds.length === 0) {
    return `Review summary (R1): ${formatDiffCounts(currentMeta)} -> ${formatFindings(currentFindings)}${dup}`;
  }
  const r1 = priorRounds[0];
  const trend = [...priorRounds.map((r, i) => `R${i + 1}(${r.findings.total})`), `R${round}(${currentFindings.total})`].join(' -> ');
  const ratio = r1.prodAdded > 0 ? ` (${(currentMeta.prodAdded / r1.prodAdded).toFixed(1)}x)` : '';
  return `Review trend: ${trend} | prod +${r1.prodAdded} -> +${currentMeta.prodAdded}${ratio} | R${round}: ${formatFindings(currentFindings)}${dup}`;
}

export function relocateTsBuildInfo(srcPath, dstPath, srcRoot, dstRoot) {
  if(!fs.existsSync(srcPath)) return false;
  try {
    const data = JSON.parse(fs.readFileSync(srcPath, 'utf8'));
    const srcDir = path.dirname(path.resolve(srcPath));
    const dstDir = path.dirname(path.resolve(dstPath));
    const absSrcRoot = srcRoot ? path.resolve(srcRoot) : '';
    const absDstRoot = dstRoot ? path.resolve(dstRoot) : '';
    const rewrite = (p) => {
      if(typeof p !== 'string' || (!p.startsWith('./') && !p.startsWith('../'))) return p;
      let abs = path.resolve(srcDir, p);
      if(absSrcRoot && absDstRoot && (abs === absSrcRoot || abs.startsWith(absSrcRoot + path.sep))) {
        const sub = path.relative(absSrcRoot, abs).split(path.sep).join('/');
        // Symlinked directories stay anchored to the source repo (tsgo resolves node_modules through realpath).
        if(!SNAPSHOT_LINKED_DIRS.some((dir) => sub === dir || sub.startsWith(dir + '/'))) {
          abs = path.join(absDstRoot, sub);
        }
      }
      let rel = path.relative(dstDir, abs).replace(/\\/g, '/');
      if(!rel.startsWith('.')) rel = './' + rel;
      return rel;
    };
    const rewriteContainer = (container) => {
      if(!container || typeof container !== 'object') return;
      for(const key of ['fileNames', 'packageJsons', 'missingPackageJsons']) {
        if(Array.isArray(container[key])) container[key] = container[key].map(rewrite);
      }
      if(container.options && typeof container.options === 'object') {
        for(const [k, v] of Object.entries(container.options)) {
          if(k === 'tsBuildInfoFile') container.options[k] = './' + path.basename(dstPath);
          else if(typeof v === 'string') container.options[k] = rewrite(v);
        }
      }
    };
    rewriteContainer(data);
    // Support classic tsc (<7) tsbuildinfo layout too, where fileNames/options live under `program`.
    rewriteContainer(data.program);
    fs.writeFileSync(dstPath, JSON.stringify(data));
    return true;
  } catch{
    return false;
  }
}

/** Ensures every parent component under `baseDir` is a real directory (never a symlink). */
function hasRealParentsWithin(baseDir, relPath) {
  if(!relPath || path.isAbsolute(relPath)) return false;
  const parts = relPath.split(path.sep);
  if(parts.some((part) => !part || part === '.' || part === '..')) return false;
  let cur = baseDir;
  for(let i = 0; i < parts.length - 1; ++i) {
    cur = path.join(cur, parts[i]);
    const st = fs.lstatSync(cur, {throwIfNoEntry: false});
    if(!st || !st.isDirectory()) return false;
  }
  return true;
}

/**
 * Links heavy read-only dirs (`node_modules`, and `public` when it matches the snapshot commit)
 * and copies tiny gitignored runtime files (`.env.local`, `src/langPackLocalVersion.ts`, fresh
 * `*.module.d.scss.ts` whose module and transitive partials resolve identically and match) into
 * `treeDir` without executing any snapshot code or following symlinked directories.
 */
export function prepareSnapshotLinks(rootDir, treeDir, {linkPublic = true} = {}) {
  const absRoot = path.resolve(rootDir);
  const absTree = path.resolve(treeDir);
  const existsInTree = (rel) => !!fs.lstatSync(path.join(absTree, rel), {throwIfNoEntry: false});

  const dirsToLink = linkPublic ? SNAPSHOT_LINKED_DIRS : SNAPSHOT_LINKED_DIRS.filter((dir) => dir !== 'public');
  for(const dirName of dirsToLink) {
    const src = path.join(absRoot, dirName);
    if(!existsInTree(dirName) && fs.existsSync(src)) {
      fs.symlinkSync(src, path.join(absTree, dirName));
    }
  }

  for(const relFile of ['.env.local', 'src/langPackLocalVersion.ts']) {
    const normalizedRel = relFile.split('/').join(path.sep);
    const src = path.join(absRoot, normalizedRel);
    if(hasRealParentsWithin(absTree, normalizedRel) && !existsInTree(normalizedRel) && fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(absTree, normalizedRel));
    }
  }

  const treeSrcStat = fs.lstatSync(path.join(absTree, 'src'), {throwIfNoEntry: false});
  if(!treeSrcStat?.isDirectory()) {
    return;
  }

  const treeInfo = findStaleModuleScss(absTree, {collectDeps: true});
  if(!treeInfo.all.length) {
    return;
  }

  if(!fs.existsSync(path.join(absRoot, 'src'))) {
    return;
  }

  // Reuse scss-types's dependency/freshness analysis on both trees: only copy declarations that
  // are fresh on the host AND whose module and transitive partials resolve to the same files and
  // match byte-for-byte inside the snapshot.
  const hostInfo = findStaleModuleScss(absRoot, {collectDeps: true});
  const hostStale = new Set(hostInfo.stale);
  const matchesHostCache = new Map();

  const matchesHostFile = (hostAbs) => {
    if(matchesHostCache.has(hostAbs)) return matchesHostCache.get(hostAbs);
    let ok = false;
    if(hostAbs.startsWith(absRoot + path.sep)) {
      const rel = path.relative(absRoot, hostAbs);
      if(hasRealParentsWithin(absTree, rel)) {
        const treeFile = path.join(absTree, rel);
        const treeStat = fs.lstatSync(treeFile, {throwIfNoEntry: false});
        if(treeStat?.isFile()) {
          try {
            ok = fs.readFileSync(hostAbs).equals(fs.readFileSync(treeFile));
          } catch{}
        }
      }
    }
    matchesHostCache.set(hostAbs, ok);
    return ok;
  };

  const sameResolvedDeps = (hostDeps, treeDeps) => {
    if(!hostDeps || !treeDeps || hostDeps.size !== treeDeps.size) return false;
    const treeRels = new Set();
    for(const depAbs of treeDeps) {
      if(!depAbs.startsWith(absTree + path.sep)) return false;
      treeRels.add(path.relative(absTree, depAbs));
    }
    for(const depAbs of hostDeps) {
      if(!depAbs.startsWith(absRoot + path.sep)) return false;
      if(!treeRels.has(path.relative(absRoot, depAbs))) return false;
    }
    return true;
  };

  const copiedDts = [];
  let maxCopiedSrcMtime = 0;
  for(const treeScssAbs of treeInfo.all) {
    const scssRel = path.relative(absTree, treeScssAbs);
    const dtsRel = scssRel.slice(0, -MODULE_SCSS_SUFFIX.length) + MODULE_DTS_SUFFIX;
    if(!hasRealParentsWithin(absTree, dtsRel) || existsInTree(dtsRel)) continue;

    const hostScssAbs = path.join(absRoot, scssRel);
    const hostDtsAbs = path.join(absRoot, dtsRel);
    if(!hostInfo.dtsFiles.has(hostDtsAbs) || hostStale.has(hostScssAbs)) continue;

    const hostDeps = hostInfo.depsByModule.get(hostScssAbs);
    const treeDeps = treeInfo.depsByModule.get(treeScssAbs);
    if(!sameResolvedDeps(hostDeps, treeDeps)) continue;
    if(!matchesHostFile(hostScssAbs)) continue;

    let depsMatch = true;
    for(const depAbs of hostDeps) {
      if(!matchesHostFile(depAbs)) {
        depsMatch = false;
        break;
      }
    }
    if(depsMatch) {
      const dst = path.join(absTree, dtsRel);
      fs.copyFileSync(hostDtsAbs, dst);
      copiedDts.push(dst);
      maxCopiedSrcMtime = Math.max(maxCopiedSrcMtime, fs.statSync(treeScssAbs).mtimeMs);
      for(const depAbs of treeDeps) {
        maxCopiedSrcMtime = Math.max(maxCopiedSrcMtime, fs.statSync(depAbs).mtimeMs);
      }
    }
  }

  // Stamp copied declarations after all writes finish so directory mtimes from copyFileSync do not
  // make a sandboxed `node scss-types.js` recompile unchanged modules.
  if(copiedDts.length) {
    const freshTime = new Date(Math.max(Date.now(), maxCopiedSrcMtime) + 20);
    for(const dst of copiedDts) {
      fs.utimesSync(dst, freshTime, freshTime);
    }
  }
}

function runCli(argv) {
  const [cmd, ...args] = argv;
  if(cmd === 'check') {
    const [reviewsDir, outDir, anchor, sha, mode, since, allowContinue] = args;
    const rawNumstat = fs.readFileSync(0, 'utf8');
    const stats = parseNumstatZ(rawNumstat);
    const currentMeta = {anchor, sha, mode, since: since || '', createdAt: Date.now(), ...stats};
    const outName = path.basename(outDir);
    const priorRounds = loadPriorRounds(reviewsDir, currentMeta, outName);
    const gate = evaluateGate(priorRounds, currentMeta);
    currentMeta.round = gate.round;

    if(priorRounds.length > 0) {
      process.stderr.write(formatTrendTable(priorRounds, currentMeta, gate) + '\n');
    }

    if(gate.reasons.length > 0 && allowContinue !== '1') {
      process.stderr.write(`[codex-review] STOP (review gate): ${gate.reasons.join('; ')}\n`);
      process.stderr.write('[codex-review] Do not pass --continue on your own. Show the trend table above to the user and ask whether to simplify/stop or run more rounds.\n');
      process.exit(5);
    }

    if(gate.reasons.length > 0 && allowContinue === '1') {
      process.stderr.write(`[codex-review] review gate overridden (--continue): ${gate.reasons.join('; ')}\n`);
    }

    fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(currentMeta, null, 2) + '\n');
    return;
  }

  if(cmd === 'summary') {
    const [reviewsDir, outDir] = args;
    const metaPath = path.join(outDir, 'meta.json');
    if(!fs.existsSync(metaPath)) return;
    const currentMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    const priorRounds = loadPriorRounds(reviewsDir, currentMeta, path.basename(outDir));
    const reviewMd = fs.existsSync(path.join(outDir, 'review.md')) ? fs.readFileSync(path.join(outDir, 'review.md'), 'utf8') : '';
    const dupOk = readStatusOk(path.join(outDir, 'duplicates.status'));
    const dupMd = dupOk && fs.existsSync(path.join(outDir, 'duplicates.md')) ? fs.readFileSync(path.join(outDir, 'duplicates.md'), 'utf8') : '';
    const line = formatPostRunSummary(priorRounds, currentMeta, countFindings(reviewMd), dupOk ? countFindings(dupMd) : null);
    process.stdout.write(line + '\n');
    return;
  }

  if(cmd === 'relocate-tsbuildinfo') {
    const [srcPath, dstPath, srcRoot, dstRoot] = args;
    if(!srcPath || !dstPath) {
      process.stderr.write('usage: codex-review-history.mjs relocate-tsbuildinfo <src> <dst> [srcRoot dstRoot]\n');
      process.exit(2);
    }
    process.exit(relocateTsBuildInfo(srcPath, dstPath, srcRoot, dstRoot) ? 0 : 1);
  }

  if(cmd === 'link-snapshot') {
    const [rootDir, treeDir, ...rest] = args;
    if(!rootDir || !treeDir) {
      process.stderr.write('usage: codex-review-history.mjs link-snapshot <rootDir> <treeDir> [--no-link-public]\n');
      process.exit(2);
    }
    prepareSnapshotLinks(rootDir, treeDir, {linkPublic: !rest.includes('--no-link-public')});
    return;
  }

  process.stderr.write('usage: codex-review-history.mjs <check|summary|relocate-tsbuildinfo|link-snapshot> ...\n');
  process.exit(2);
}

if(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2));
}
