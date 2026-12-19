import {chmodSync, renameSync, rmSync, writeFileSync} from 'fs';

export type WriteAtomicOptions = {
  tmpPath?: string;
  mode?: number;
};

export default function writeAtomic(filePath: string, data: string, options?: WriteAtomicOptions) {
  const tmpPath = options?.tmpPath ?? filePath + '.tmp';
  const mode = options?.mode;
  try {
    if(mode !== undefined) {
      rmSync(tmpPath, {force: true});
      writeFileSync(tmpPath, data, {mode});
      chmodSync(tmpPath, mode);
    } else {
      writeFileSync(tmpPath, data);
    }
    renameSync(tmpPath, filePath);
  } catch(err) {
    try {
      rmSync(tmpPath, {force: true});
    } catch{}
    throw err;
  }
}
