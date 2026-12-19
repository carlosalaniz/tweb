// Exits with its parent so a SIGKILLed test runner or preview server cannot orphan a child process.
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const explicitParent = Number(process.env.TWEB_PARENT_PID);
const expectedParent = explicitParent > 0 ? explicitParent : process.ppid;
const parentAlive = () => {
  if(process.platform !== 'win32') {
    if(process.ppid !== expectedParent) return false;
    return explicitParent > 0 || expectedParent > 1;
  }
  try {
    process.kill(expectedParent, 0);
    return true;
  } catch(err) {
    return err?.code === 'EPERM';
  }
};
if(!parentAlive()) process.exit(0);

const pollMs = Math.max(50, Number(process.env.TWEB_PARENT_POLL_MS) || 5000);
setInterval(() => {
  if(!parentAlive()) process.exit(0);
}, pollMs).unref();

const target = process.argv[2];
if(!target) {
  process.stderr.write('usage: node scripts/run-with-parent.mjs <script> [args...]\n');
  process.exit(2);
}

const resolved = path.resolve(target);
process.argv = [process.argv[0], resolved, ...process.argv.slice(3)];
await import(pathToFileURL(resolved).href);
