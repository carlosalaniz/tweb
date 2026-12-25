import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {describe, expect, it} from 'vitest';
import {
  DEFAULT_NOTIFICATION_TIMEOUT_SECONDS,
  NON_INTERACTIVE_PREFIX,
  evaluateRunCommand,
  handleHookStream
} from '../../.agents/hooks/non-interactive-shell.mjs';
import {useTempDir} from './helpers/tempDir';

const isPosix = process.platform !== 'win32';

// Strip inherited GIT_* variables and global/system Git config so tests never touch a caller's repo.
const cleanGitEnv: NodeJS.ProcessEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1'
};

function runRewritten(commandLine: string, extraEnv?: NodeJS.ProcessEnv, timeout = 5000) {
  const result = evaluateRunCommand({CommandLine: commandLine}, 'linux');
  const rewritten = result.overwrite?.CommandLine ?? commandLine;
  return spawnSync('bash', ['-c', rewritten], {
    encoding: 'utf8',
    timeout,
    env: extraEnv ? {...cleanGitEnv, ...extraEnv} : cleanGitEnv
  });
}

function runInPty(commandLine: string, extraEnv?: NodeJS.ProcessEnv, timeout = 5000) {
  const py = `
import fcntl, os, pty, select, subprocess, sys, termios, time
cmd = sys.argv[1]
m, s = pty.openpty()
def setup_ctty():
    os.setsid()
    fcntl.ioctl(s, termios.TIOCSCTTY, 0)
p = subprocess.Popen(["bash", "-c", cmd], stdin=s, stdout=s, stderr=s, preexec_fn=setup_ctty, close_fds=True)
os.close(s)
out = bytearray()
deadline = time.monotonic() + float(sys.argv[2])
while True:
    rem = deadline - time.monotonic()
    if rem <= 0:
        p.kill()
        p.wait()
        sys.exit(124)
    r, _, _ = select.select([m], [], [], min(0.1, rem))
    if r:
        try:
            data = os.read(m, 4096)
            if not data:
                break
            out.extend(data)
        except OSError:
            break
    elif p.poll() is not None:
        break
os.close(m)
p.wait()
sys.stdout.buffer.write(out)
sys.exit(p.returncode if p.returncode is not None else 1)
`;
  return spawnSync('python3', ['-c', py, commandLine, String(timeout / 1000)], {
    encoding: 'utf8',
    timeout: timeout + 1000,
    env: extraEnv ? {...cleanGitEnv, ...extraEnv} : cleanGitEnv
  });
}

const canOpenPty = isPosix && (() => {
  const probe = spawnSync('python3', ['-c', 'import os, pty; m, s = pty.openpty(); os.close(m); os.close(s)'], {
    stdio: 'ignore',
    timeout: 3000
  });
  return probe.status === 0;
})();

describe('non-interactive-shell PreToolUse hook', () => {
  const makeTempDir = useTempDir();

  it('prepends the non-interactive prefix and default NotificationTimeoutSeconds on POSIX non-daemon commands', () => {
    const res = evaluateRunCommand({CommandLine: 'echo hello'}, 'linux');
    expect(res.overwrite?.CommandLine).toContain('exec </dev/null');
    expect(res.overwrite?.CommandLine).toContain('PAGER=cat');
    expect(res.overwrite?.CommandLine).toContain('GIT_PAGER=cat');
    expect(res.overwrite?.CommandLine).toContain('GIT_ASKPASS=/bin/false');
    expect(res.overwrite?.CommandLine).toContain('npm_config_yes=false');
    expect(res.overwrite?.CommandLine?.endsWith('\necho hello')).toBe(true);
    expect(res.overwrite?.NotificationTimeoutSeconds).toBe(DEFAULT_NOTIFICATION_TIMEOUT_SECONDS);
  });

  it('skips the POSIX prefix on Windows while still injecting default NotificationTimeoutSeconds', () => {
    expect(evaluateRunCommand({CommandLine: 'Write-Output hi'}, 'win32')).toEqual({
      overwrite: {NotificationTimeoutSeconds: DEFAULT_NOTIFICATION_TIMEOUT_SECONDS}
    });
    expect(evaluateRunCommand({CommandLine: 'Write-Output hi', NotificationTimeoutSeconds: 60}, 'win32')).toEqual({});
  });

  it('preserves explicit NotificationTimeoutSeconds and omits timeout for daemons', () => {
    expect(evaluateRunCommand({CommandLine: 'echo hello', NotificationTimeoutSeconds: 60}, 'linux')).toEqual({
      overwrite: {CommandLine: `${NON_INTERACTIVE_PREFIX}\necho hello`}
    });
    expect(evaluateRunCommand({CommandLine: 'node server.js', IsDaemon: true}, 'linux')).toEqual({
      overwrite: {CommandLine: `${NON_INTERACTIVE_PREFIX}\nnode server.js`}
    });
  });

  it('is idempotent when the prefix is already present and ignores empty commands', () => {
    const already = `${NON_INTERACTIVE_PREFIX}\necho hi`;
    expect(evaluateRunCommand({CommandLine: already, NotificationTimeoutSeconds: 30}, 'linux')).toEqual({});
    expect(evaluateRunCommand({CommandLine: '   ', IsDaemon: true}, 'linux')).toEqual({});
  });

  it.skipIf(!isPosix)('preserves pipes, heredocs, and exit codes', () => {
    const piped = runRewritten('echo "console.log(42)" | node');
    expect(piped.status).toBe(0);
    expect(piped.stdout.trim()).toBe('42');

    const heredoc = runRewritten('node - <<\'NODE\'\nconsole.log(\'heredoc-ok\')\nNODE');
    expect(heredoc.status).toBe(0);
    expect(heredoc.stdout.trim()).toBe('heredoc-ok');

    const exitCode = runRewritten('exit 7');
    expect(exitCode.status).toBe(7);
  });

  it.skipIf(!canOpenPty)('detaches stdin and disables pagers under a live PTY', () => {
    const ttyProbe = 'node -e "console.log(Boolean(process.stdin.isTTY))"';
    const rawTty = runInPty(ttyProbe);
    expect(rawTty.status).toBe(0);
    expect(rawTty.stdout.trim()).toBe('true');

    const rewrittenTty = runInPty(evaluateRunCommand({CommandLine: ttyProbe}, 'linux').overwrite!.CommandLine);
    expect(rewrittenTty.status).toBe(0);
    expect(rewrittenTty.stdout.trim()).toBe('false');

    const dir = makeTempDir('ni-pty-');
    const a = path.join(dir, 'a');
    const b = path.join(dir, 'b');
    fs.writeFileSync(a, 'from-a\n');
    fs.writeFileSync(b, 'from-b\n');

    const rmRes = runInPty(evaluateRunCommand({CommandLine: `rm -i ${JSON.stringify(a)}`}, 'linux').overwrite!.CommandLine);
    expect(rmRes.status).not.toBe(124);
    expect(fs.existsSync(a)).toBe(true);

    const cpRes = runInPty(evaluateRunCommand({CommandLine: `cp -i ${JSON.stringify(a)} ${JSON.stringify(b)}`}, 'linux').overwrite!.CommandLine);
    expect(cpRes.status).not.toBe(124);
    expect(fs.readFileSync(b, 'utf8')).toBe('from-b\n');

    const longFile = path.join(dir, 'long.txt');
    fs.writeFileSync(longFile, Array.from({length: 200}, (_, i) => `line ${i}`).join('\n') + '\n');
    const diffCmd = `git diff --no-index /dev/null ${JSON.stringify(longFile)}`;
    const diffRes = runInPty(evaluateRunCommand({CommandLine: diffCmd}, 'linux').overwrite!.CommandLine, {
      PAGER: 'less',
      GIT_PAGER: 'less'
    });
    expect(diffRes.status).not.toBe(124);
    expect(diffRes.stdout).toContain('line 199');
  });

  it.skipIf(!isPosix)('fails fast on bare git commit and -F - while allowing -m and explicit GIT_EDITOR overrides', () => {
    const dir = makeTempDir('ni-git-');
    const git = `git -C ${JSON.stringify(dir)} -c user.name=t -c user.email=t@t`;
    expect(runRewritten(`git -C ${JSON.stringify(dir)} init -q`).status).toBe(0);
    fs.writeFileSync(path.join(dir, 'file.txt'), '1\n');
    expect(runRewritten(`${git} add file.txt`).status).toBe(0);

    const bareCommit = runRewritten(`${git} commit`);
    expect(bareCommit.signal).toBeNull();
    expect(bareCommit.status).not.toBe(0);

    const stdinCommit = runRewritten(`${git} commit -F -`);
    expect(stdinCommit.signal).toBeNull();
    expect(stdinCommit.status).not.toBe(0);

    const msgCommit = runRewritten(`${git} commit -m "initial"`);
    expect(msgCommit.status).toBe(0);

    const overrideCommit = runRewritten(`GIT_EDITOR=true ${git} commit --amend`);
    expect(overrideCommit.status).toBe(0);
  });

  it('decodes split multibyte UTF-8 stream chunks without corruption', async() => {
    const unicodeCmd = 'echo "привет мир"';
    const payloadBuf = Buffer.from(JSON.stringify({toolCall: {name: 'run_command', args: {CommandLine: unicodeCmd}}}), 'utf8');
    // Split right between the two UTF-8 bytes of the Cyrillic letter `п` (0xd0, 0xbf).
    const cyrillicStart = payloadBuf.indexOf(Buffer.from('п', 'utf8'));
    expect(cyrillicStart).toBeGreaterThan(0);

    const stream = Readable.from([
      payloadBuf.subarray(0, cyrillicStart + 1),
      payloadBuf.subarray(cyrillicStart + 1)
    ]);
    const parsed = await handleHookStream(stream, 'linux');
    expect(parsed.overwrite?.CommandLine).toBe(`${NON_INTERACTIVE_PREFIX}\n${unicodeCmd}`);
    expect(parsed.overwrite?.CommandLine).not.toContain('\uFFFD');
    expect(parsed.overwrite?.NotificationTimeoutSeconds).toBe(DEFAULT_NOTIFICATION_TIMEOUT_SECONDS);
  });

  it('handles hook CLI JSON contract and fails open on invalid JSON', () => {
    const hookScript = path.resolve(process.cwd(), '.agents/hooks/non-interactive-shell.mjs');
    const valid = spawnSync(process.execPath, [hookScript], {
      input: JSON.stringify({toolCall: {name: 'run_command', args: {CommandLine: 'echo ok'}}}),
      encoding: 'utf8',
      timeout: 5000
    });
    expect(valid.status).toBe(0);
    expect(JSON.parse(valid.stdout)).toEqual({
      overwrite: {
        ...(isPosix ? {CommandLine: `${NON_INTERACTIVE_PREFIX}\necho ok`} : {}),
        NotificationTimeoutSeconds: DEFAULT_NOTIFICATION_TIMEOUT_SECONDS
      }
    });

    const invalid = spawnSync(process.execPath, [hookScript], {
      input: '{bad json',
      encoding: 'utf8',
      timeout: 5000
    });
    expect(invalid.status).toBe(0);
    expect(JSON.parse(invalid.stdout)).toEqual({});
  });
});
