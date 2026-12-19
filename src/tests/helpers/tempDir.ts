import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach} from 'vitest';

export function useTempDir() {
  const dirs: string[] = [];

  afterEach(() => {
    while(dirs.length) {
      fs.rmSync(dirs.pop()!, {recursive: true, force: true});
    }
  });

  return function makeTempDir(prefix: string) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  };
}
