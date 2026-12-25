export const DEFAULT_NOTIFICATION_TIMEOUT_SECONDS = 180;

// Detach stdin from the PTY (`exec </dev/null`) so tools checking `isatty(0)` or reading stdin
// get immediate EOF instead of blocking, and force non-interactive defaults for tools that
// otherwise open `/dev/tty`, launch pagers on a PTY stdout, or auto-install missing npx packages.
export const NON_INTERACTIVE_PREFIX =
  'exec </dev/null; export PAGER=cat GIT_PAGER=cat GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/bin/false COREPACK_ENABLE_DOWNLOAD_PROMPT=0 GH_PROMPT_DISABLED=1 DEBIAN_FRONTEND=noninteractive GIT_EDITOR=false GIT_SEQUENCE_EDITOR=false EDITOR=false VISUAL=false SSH_ASKPASS=/bin/false SSH_ASKPASS_REQUIRE=force npm_config_yes=false';

export function evaluateRunCommand(args = {}, platform = process.platform) {
  const overwrite = {};
  const commandLine = typeof args.CommandLine === 'string' ? args.CommandLine : '';

  if(platform !== 'win32' && commandLine.trim() && !commandLine.startsWith(NON_INTERACTIVE_PREFIX)) {
    overwrite.CommandLine = `${NON_INTERACTIVE_PREFIX}\n${commandLine}`;
  }

  const isDaemon = args.IsDaemon === true;
  const hasTimeout = typeof args.NotificationTimeoutSeconds === 'number' && args.NotificationTimeoutSeconds > 0;
  if(!isDaemon && !hasTimeout) {
    overwrite.NotificationTimeoutSeconds = DEFAULT_NOTIFICATION_TIMEOUT_SECONDS;
  }

  return Object.keys(overwrite).length > 0 ? {overwrite} : {};
}

export async function handleHookStream(stream, platform = process.platform) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  const payload = raw.trim() ? JSON.parse(raw) : {};
  return evaluateRunCommand(payload?.toolCall?.args || {}, platform);
}

if(import.meta.main) {
  handleHookStream(process.stdin).then((result) => {
    process.stdout.write(JSON.stringify(result));
  }).catch(() => {
    process.stdout.write('{}');
  });
}
