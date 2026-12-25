import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterAll} from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');

export function createOxlintRuleTester(ruleName: string, extension: '.ts' | '.tsx' = '.tsx') {
  const dir = mkdtempSync(path.join(tmpdir(), `tweb-${ruleName}-`));
  afterAll(() => rmSync(dir, {recursive: true, force: true}));

  const fixtureName = `fixture${extension}`;
  const pattern = new RegExp(`${fixtureName.replace('.', '\\.')}:(\\d+):\\d+:.*${ruleName}`, 'g');

  return function reportedLines(source: string, options?: Record<string, unknown>) {
    const file = path.join(dir, fixtureName);
    const config = path.join(dir, '.oxlintrc.json');
    writeFileSync(file, source);
    writeFileSync(config, JSON.stringify({
      jsPlugins: [{name: 'tweb', specifier: path.join(ROOT, 'scripts/oxlint/twebPlugin.mjs')}],
      categories: {correctness: 'off'},
      rules: {[`tweb/${ruleName}`]: options ? ['error', options] : 'error'}
    }));

    let output: string;
    try {
      output = execFileSync(path.join(ROOT, 'node_modules/.bin/oxlint'), ['-c', config, '-f', 'unix', file], {encoding: 'utf8', stdio: 'pipe'});
    } catch(err) {
      output = (err as {stdout: string}).stdout;
    }

    return [...output.matchAll(pattern)].map((match) => +match[1]);
  };
}

// * the lines a fixture marks with `// reported` (`{/* reported */}` in JSX)
export const markedLines = (source: string) =>
  source.split('\n').flatMap((line, index) => /\/\/ reported|\/\* reported \*\//.test(line) ? [index + 1] : []);
