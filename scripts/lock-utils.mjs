// Shared process-liveness check and mkdir-based directory locking with safe stale-lock recovery.
import {lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';

export function processAlive(pid) {
  // kill(0) would signal our own process group, and answer for it
  if(!(pid > 0)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch(e) {
    return e?.code === 'EPERM';
  }
}

export function tryAcquireDirLock(lockPath, staleWithoutPidMs = 60_000) {
  const holder = () => {
    try {
      return +readFileSync(join(lockPath, 'pid'), 'utf8') || undefined;
    } catch{}
  };
  const stat = (p) => lstatSync(p, {throwIfNoEntry: false});

  for(let attempt = 0; attempt < 2; ++attempt) {
    let taken = false;
    try {
      mkdirSync(lockPath);
      taken = true;
      writeFileSync(join(lockPath, 'pid'), String(process.pid));
      return () => {
        try {
          rmSync(lockPath, {recursive: true, force: true});
        } catch{}
      };
    } catch(e) {
      if(taken) rmSync(lockPath, {recursive: true, force: true});
      if(taken || e?.code !== 'EEXIST') throw e;
    }

    const pid = holder();
    const held = stat(lockPath);
    if(held && (pid ? !processAlive(pid) : Date.now() - held.mtimeMs > staleWithoutPidMs)) {
      try {
        mkdirSync(lockPath + '.break');
        try {
          // Compare the directory mtime too because a new lock may exist before its holder writes the PID.
          if(holder() === pid && stat(lockPath)?.mtimeMs === held.mtimeMs) {
            rmSync(lockPath, {recursive: true, force: true});
          }
        } finally {
          rmSync(lockPath + '.break', {recursive: true, force: true});
        }
        continue;
      } catch{}
    }
    return undefined;
  }
  return undefined;
}

export async function acquireDirLock(lockPath, {
  staleWithoutPidMs = 60_000,
  waitMs = 180_000,
  pollMs = 100,
  label = 'lock'
} = {}) {
  mkdirSync(dirname(lockPath), {recursive: true});
  const deadline = Date.now() + waitMs;
  for(;;) {
    const release = tryAcquireDirLock(lockPath, staleWithoutPidMs);
    if(release) return release;
    if(Date.now() >= deadline) {
      throw new Error(`timed out waiting for ${label}: ${lockPath}`);
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}
