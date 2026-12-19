/*
 * Types for `*.module.scss` via `typed-scss-modules`. The generated files are gitignored: a checkout without them falls back to
 * the untyped wildcard instead of failing to compile.
 */

const {spawn, spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const GLOB = 'src/**/*.module.scss';
const MODULE_SCSS_SUFFIX = '.module.scss';
const MODULE_DTS_SUFFIX = '.module.d.scss.ts';

// Shared settings for both the watch CLI and the filtered worker so both emit identical declarations.
const BASE_OPTIONS = {
  // `foo.module.d.scss.ts` rather than `foo.module.scss.d.ts` — the TypeScript 5+ shape, which does
  // not pretend to be the declaration of a `foo.module.scss.ts` that does not exist.
  allowArbitraryExtensions: true,
  // The SCSS is the source of truth: `.popupContainer` stays `popupContainer`, `.Item` stays `Item`.
  // Any renaming here would put the types out of step with what the bundler actually emits.
  nameFormat: ['none'],
  exportType: 'default',
  quoteType: 'single',
  logLevel: 'error'
};

const ARGS = [
  GLOB,
  ...(BASE_OPTIONS.allowArbitraryExtensions ? ['--allowArbitraryExtensions'] : []),
  '--nameFormat', ...BASE_OPTIONS.nameFormat,
  '--exportType', BASE_OPTIONS.exportType,
  '--quoteType', BASE_OPTIONS.quoteType,
  '--updateStaleOnly',
  '--logLevel', BASE_OPTIONS.logLevel
];

const WORKER_OPTIONS = {
  ...BASE_OPTIONS,
  // Staleness (including transitive @use/@import/@forward partials) is already filtered before spawning.
  updateStaleOnly: false
};

let resolvedTsmBin;
function resolveTsmBin() {
  if(!resolvedTsmBin) {
    resolvedTsmBin = require.resolve('typed-scss-modules/dist/lib/cli.js');
  }
  return resolvedTsmBin;
}

// Dart Sass shouts about the legacy JS API on every single run; `typed-scss-modules` has no modern
// API mode and no way to silence it, so the block is dropped here instead of in every dev log.
const LEGACY_SASS_API_WARNING = /legacy-js-api/;

const STDIO = ['ignore', 'inherit', 'pipe'];

// Vite evaluates vite.config.ts again, in the same process, on every dev-server restart (an edited
// config, `.env.local`, a config dependency). One watcher per process, or every restart leaves one more
// `typed-scss-modules --watch` running until the server exits.
const WATCHER_KEY = Symbol.for('tweb.watchScssTypes');
const RUN_WITH_PARENT = path.join(__dirname, 'scripts', 'run-with-parent.mjs');

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\/|(['"])(?:\\.|(?!\1)[^\\\n])*\1|\/\/[^\n]*/g, (match, quote) => quote ? match : '');
}

function extractSassSpecifiers(source) {
  const clean = stripComments(source);
  // Conservatively bail out to Dart Sass on legacy `@import` or dynamic `meta.load-css(...)`.
  if(/@import\b|\bload-css\s*\(/.test(clean)) {
    return null;
  }

  const specs = [];
  const useOrForward = /@(?:use|forward)\s*(['"])([^'"]+)\1/g;
  let match;
  while((match = useOrForward.exec(clean)) !== null) {
    specs.push(match[2]);
  }

  return specs;
}

function resolveSassImport(fromFile, spec, scssMtimes, dirMtimes) {
  if(!spec || spec.startsWith('sass:') || /^(?:https?:)?\/\//i.test(spec)) {
    return undefined;
  }
  // Dart Sass bundles local `.css` files loaded via `@use`/`@forward`; bail out conservatively.
  if(spec.endsWith('.css')) {
    return null;
  }

  const base = path.resolve(path.dirname(fromFile), spec);
  const dir = path.dirname(base);
  const name = path.basename(base);
  const hasExt = /\.(?:scss|sass)$/i.test(name);
  // Dart Sass resolves direct .scss/.sass files before directory index files (and checks .css too).
  const groups = hasExt ? [
    [base, path.join(dir, '_' + name)]
  ] : [
    [
      base + '.scss',
      path.join(dir, '_' + name + '.scss'),
      base + '.sass',
      path.join(dir, '_' + name + '.sass'),
      base + '.css',
      path.join(dir, '_' + name + '.css')
    ],
    [
      path.join(base, 'index.scss'),
      path.join(base, '_index.scss'),
      path.join(base, 'index.sass'),
      path.join(base, '_index.sass'),
      path.join(base, 'index.css'),
      path.join(base, '_index.css')
    ]
  ];

  // Track the newest directory among skipped higher-priority or sibling candidates: deleting a
  // shadowing partial advances its parent dir's mtime without touching the older fallback file.
  let shadowDirMtime = 0;
  const noteShadowDir = (candidatePath) => {
    const parent = path.dirname(candidatePath);
    let mtime = dirMtimes.get(parent);
    if(mtime === undefined) {
      try {
        mtime = fs.statSync(parent).mtimeMs;
      } catch{
        mtime = 0;
      }
      dirMtimes.set(parent, mtime);
    }
    if(mtime > shadowDirMtime) {
      shadowDirMtime = mtime;
    }
  };

  const existsAsFile = (candidate) => {
    if(scssMtimes.has(candidate)) return true;
    try {
      const stat = fs.statSync(candidate);
      if(stat.isFile()) {
        scssMtimes.set(candidate, stat.mtimeMs);
        return true;
      }
    } catch{}
    return false;
  };

  for(const group of groups) {
    const matches = [];
    for(const candidate of group) {
      if(existsAsFile(candidate)) matches.push(candidate);
      else noteShadowDir(candidate);
    }
    if(matches.length > 1) {
      return null;
    }
    if(matches.length === 1) {
      // Conservatively bail out on indented `.sass` or local `.css` targets instead of parsing them.
      if(!matches[0].endsWith('.scss')) {
        return null;
      }
      return {file: matches[0], shadowDirMtime};
    }
  }

  return null;
}

/**
 * `typed-scss-modules --updateStaleOnly` compiles every `.module.scss` through Dart Sass before
 * comparing mtimes (~4.8 s on a clean tree). Pre-filtering by mtime (including transitive `@use`/
 * `@import`/`@forward` partials and directory mtimes for deleted partials) skips Sass when clean.
 */
function findStaleModuleScss(rootDir = __dirname, {collectDeps = false} = {}) {
  const srcDir = path.join(path.resolve(rootDir), 'src');
  if(!fs.existsSync(srcDir)) {
    return {all: [], stale: [], orphans: [], dtsFiles: new Map(), depsByModule: new Map()};
  }

  const moduleFiles = [];
  const dtsFiles = new Map();
  const scssMtimes = new Map();
  const dirMtimes = new Map();
  let globalMaxChangeMtime = 0;

  const noteMtime = (mtimeMs) => {
    if(mtimeMs > globalMaxChangeMtime) {
      globalMaxChangeMtime = mtimeMs;
    }
  };

  const walk = (dir) => {
    // Deleting an imported or shadowing partial advances its parent directory's mtime without
    // touching any remaining stylesheet; tracking directory mtimes catches both cases.
    try {
      const dirMtime = fs.statSync(dir).mtimeMs;
      dirMtimes.set(dir, dirMtime);
      noteMtime(dirMtime);
    } catch{}

    for(const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      if(entry.name.startsWith('.') || entry.name === 'node_modules') {
        continue;
      }

      const full = path.join(dir, entry.name);
      if(entry.isDirectory()) {
        walk(full);
      } else if(entry.isFile() || entry.isSymbolicLink()) {
        const isDts = entry.name.endsWith(MODULE_DTS_SUFFIX);
        const isStyle = !isDts && (entry.name.endsWith('.scss') || entry.name.endsWith('.sass') || entry.name.endsWith('.css'));
        if(!isDts && !isStyle) {
          continue;
        }

        let stat;
        try {
          stat = fs.statSync(full);
        } catch{
          continue;
        }
        if(!stat.isFile()) {
          continue;
        }

        if(isDts) {
          dtsFiles.set(full, stat.mtimeMs);
        } else {
          scssMtimes.set(full, stat.mtimeMs);
          noteMtime(stat.mtimeMs);

          if(entry.name.endsWith(MODULE_SCSS_SUFFIX)) {
            moduleFiles.push({file: full, mtimeMs: stat.mtimeMs});
          }
        }
      }
    }
  };
  walk(srcDir);

  const orphans = [];
  for(const dtsPath of dtsFiles.keys()) {
    const scssPath = dtsPath.slice(0, -MODULE_DTS_SUFFIX.length) + MODULE_SCSS_SUFFIX;
    if(!scssMtimes.has(scssPath)) {
      orphans.push(dtsPath);
    }
  }

  const specsCache = new Map();
  const analysisCache = new Map();
  const visiting = new Set();

  const readSpecs = (file) => {
    if(specsCache.has(file)) {
      return specsCache.get(file);
    }

    const specs = extractSassSpecifiers(fs.readFileSync(file, 'utf8'));
    specsCache.set(file, specs);
    return specs;
  };

  const analyzeFile = (file) => {
    if(analysisCache.has(file)) {
      return analysisCache.get(file);
    }

    let maxMtime = scssMtimes.get(file) || 0;
    const deps = new Set();
    let cyclic = false;
    let unresolved = false;
    visiting.add(file);

    try {
      const specs = readSpecs(file);
      if(specs === null) {
        maxMtime = Infinity;
        unresolved = true;
      } else for(const spec of specs) {
        const resolved = resolveSassImport(file, spec, scssMtimes, dirMtimes);
        if(resolved === undefined) {
          continue;
        }
        if(resolved === null) {
          maxMtime = Infinity;
          unresolved = true;
          break;
        }
        const {file: dep, shadowDirMtime} = resolved;
        if(shadowDirMtime > maxMtime) {
          maxMtime = shadowDirMtime;
        }
        deps.add(dep);
        if(visiting.has(dep)) {
          cyclic = true;
          maxMtime = Math.max(maxMtime, scssMtimes.get(dep) || 0);
          continue;
        }
        const child = analyzeFile(dep);
        if(child.cyclic) {
          cyclic = true;
        }
        if(child.deps === null) {
          maxMtime = Infinity;
          unresolved = true;
          break;
        }
        for(const nested of child.deps) {
          deps.add(nested);
        }
        maxMtime = Math.max(maxMtime, child.mtime);
      }
    } catch{
      maxMtime = Infinity;
      unresolved = true;
    } finally {
      visiting.delete(file);
    }

    const result = {mtime: maxMtime, cyclic, deps: unresolved ? null : deps};
    // Cache every completed acyclic node (including shared partials) so each partial is scanned once.
    if(!cyclic) {
      analysisCache.set(file, result);
    }

    return result;
  };

  const stale = [];
  const depsByModule = new Map();
  for(const {file, mtimeMs} of moduleFiles) {
    const dtsPath = file.slice(0, -MODULE_SCSS_SUFFIX.length) + MODULE_DTS_SUFFIX;
    const dtsMtime = dtsFiles.get(dtsPath);
    // Conservative `>=` matches typed-scss-modules's `<` freshness check so same-tick edits are caught.
    const directStale = dtsMtime === undefined || mtimeMs >= dtsMtime;
    if(collectDeps) {
      const info = analyzeFile(file);
      if(info.deps !== null) {
        depsByModule.set(file, info.deps);
      }
      if(directStale || info.deps === null || info.mtime >= dtsMtime) {
        stale.push(file);
      }
      continue;
    }

    if(directStale) {
      stale.push(file);
      continue;
    }

    if(globalMaxChangeMtime >= dtsMtime) {
      const info = analyzeFile(file);
      if(info.deps === null || info.mtime >= dtsMtime) {
        stale.push(file);
      }
    }
  }

  return {
    all: moduleFiles.map(({file}) => file),
    stale,
    orphans,
    dtsFiles,
    depsByModule
  };
}

function createLegacySassWarningFilter() {
  let dropping = false;
  return (lines) => lines.filter((line) => {
    if(LEGACY_SASS_API_WARNING.test(line)) {
      dropping = true;
      return false;
    }

    if(dropping && !line.trim()) {
      return false;
    }

    dropping = false;
    return true;
  });
}

function forwardStderr(stderr) {
  let carry = '';
  const keepLines = createLegacySassWarningFilter();

  stderr.on('data', (chunk) => {
    const lines = (carry + chunk).split('\n');
    carry = lines.pop();
    const text = keepLines(lines).join('\n');
    if(text.trim()) {
      process.stderr.write(text + '\n');
    }
  });
}

function filterLegacySassWarning(stderrText) {
  if(!stderrText) {
    return '';
  }

  return createLegacySassWarningFilter()(stderrText.split('\n')).join('\n').trim();
}

async function runFilesWorker(files) {
  const tsmLibDir = path.dirname(resolveTsmBin());
  const {writeFile} = require(path.join(tsmLibDir, 'core', 'write-file'));
  const {setAlertsLogLevel} = require(path.join(tsmLibDir, 'core', 'alerts'));
  const {loadConfig, mergeOptions} = require(path.join(tsmLibDir, 'load'));
  const configOptions = await loadConfig();
  const options = mergeOptions(WORKER_OPTIONS, configOptions);
  setAlertsLogLevel(options.logLevel);
  await Promise.all(files.map((file) => writeFile(file, options)));
}

function generateScssTypes({rootDir = __dirname, force = false} = {}) {
  const {all, stale, orphans} = findStaleModuleScss(rootDir);
  for(const orphan of orphans) {
    try {
      fs.unlinkSync(orphan);
    } catch{}
  }

  const targets = force ? all : stale;
  if(!targets.length) {
    return {compiled: 0, removed: orphans.length};
  }

  // Pass targets via a temp file instead of spawnSync stdin: some sandboxes never deliver EOF on
  // synchronous stdin pipes, causing readFileSync(0) in the child to hang.
  const listPath = path.join(os.tmpdir(), `scss-types-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(listPath, JSON.stringify(targets));
  let result;
  try {
    result = spawnSync(process.execPath, [__filename, '--files', listPath], {
      cwd: rootDir,
      stdio: STDIO
    });
  } finally {
    try {
      fs.unlinkSync(listPath);
    } catch{}
  }

  const stderr = filterLegacySassWarning(result.stderr?.toString());
  if(stderr) {
    process.stderr.write(stderr + '\n');
  }

  if(result.status) {
    process.exit(result.status);
  }

  return {compiled: targets.length, removed: orphans.length};
}

function watchScssTypes() {
  const running = globalThis[WATCHER_KEY];
  if(running && running.exitCode === null && running.signalCode === null) {
    return running;
  }

  generateScssTypes();

  const child = spawn(process.execPath, [RUN_WITH_PARENT, resolveTsmBin(), ...ARGS, '--watch', '--ignoreInitial'], {
    stdio: STDIO,
    env: {...process.env, TWEB_PARENT_PID: String(process.pid)}
  });
  forwardStderr(child.stderr);
  const stop = () => child.kill();
  process.on('exit', stop);
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  child.once('exit', () => {
    process.off('exit', stop);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  });
  globalThis[WATCHER_KEY] = child;
  return child;
}

if(require.main === module) {
  const filesIdx = process.argv.indexOf('--files');
  if(filesIdx !== -1) {
    const listPath = process.argv[filesIdx + 1];
    const files = JSON.parse(fs.readFileSync(listPath, 'utf8'));
    runFilesWorker(files).catch((err) => {
      process.stderr.write((err?.stack || String(err)) + '\n');
      process.exit(1);
    });
  } else if(process.argv.includes('--watch')) {
    watchScssTypes();
  } else {
    generateScssTypes({force: process.argv.includes('--force')});
  }
}

module.exports = {
  MODULE_DTS_SUFFIX,
  MODULE_SCSS_SUFFIX,
  findStaleModuleScss,
  generateScssTypes,
  watchScssTypes
};
