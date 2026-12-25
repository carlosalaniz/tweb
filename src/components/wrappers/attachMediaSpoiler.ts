import wrapMediaSpoiler, {captureVideoFocus, coverVideoButton} from '@components/wrappers/mediaSpoiler';
import {Middleware} from '@helpers/middleware';

type Options = Omit<Parameters<typeof wrapMediaSpoiler>[0], 'middleware'>;

export default async function attachMediaSpoiler(
  host: HTMLElement,
  middleware: Middleware,
  options: Options | Promise<Options>,
  prepare?: (spoiler: HTMLElement) => void
) {
  const restoreFocus = captureVideoFocus(host);
  // The message can enter the chat before its media promises settle, including on a failed download.
  host.classList.add('is-spoiler-pending');
  middleware.onClean(() => host.classList.remove('is-spoiler-pending'));
  const resolved = await options;
  if(!middleware()) return;
  const spoiler = await wrapMediaSpoiler({...resolved, middleware});
  if(!spoiler || !middleware()) return;
  if(resolved.video) coverVideoButton(host, spoiler);
  prepare?.(spoiler);
  host.append(spoiler);
  host.classList.remove('is-spoiler-pending');
  restoreFocus?.(spoiler);
}
