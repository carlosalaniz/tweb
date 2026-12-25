import {getHeavyAnimationPromise} from '@hooks/useHeavyAnimationCheck';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {initVideoHls} from '@lib/hls/initVideoHls';
import apiManagerProxy from '@lib/apiManagerProxy';
import {Middleware} from '@helpers/middleware';
import {pinObjectURL} from '@helpers/objectUrl';
import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';

function updateStreamInUse(url: string, inUse: boolean, accountNumber: ActiveAccountNumber) {
  if(url.includes('stream/')) {
    apiManagerProxy.serviceMessagePort?.invokeVoid('toggleStreamInUse', {url, inUse, accountNumber});
  }
}

export default function createVideo({
  pip,
  middleware,
  pinSrc
}: {
  pip?: boolean,
  middleware?: Middleware,
  pinSrc?: boolean
}) {
  const video = document.createElement('video');
  if(!pip) video.disablePictureInPicture = true;
  video.setAttribute('playsinline', 'true');

  middleware?.onDestroy(async() => {
    await getHeavyAnimationPromise();
    clearMediaElementSource(video);
  });

  let originalSrc = video.src;
  let unpin: VoidFunction | undefined;
  if(pinSrc) middleware?.onClean(() => unpin?.());
  // * the stream is the account's the source was set for: it is released after a switch too
  let srcAccountNumber = getCurrentAccount();
  Object.defineProperty(video, 'src', {
    get: () => {
      return originalSrc;
    },
    set: (newValue) => {
      // Chromium's MP4 repair replaces src directly, bypassing the original loader.
      if(pinSrc) {
        unpin?.();
        unpin = newValue && middleware?.() ? pinObjectURL(newValue) : undefined;
      }
      // * the new source is taken before the old one is let go of: a source of the same file (Chromium's mp4 fix)
      // * keeps its stream, which let go of first would be dropped with its parts on their way
      const previousAccountNumber = srcAccountNumber;
      srcAccountNumber = getCurrentAccount();
      updateStreamInUse(newValue, true, srcAccountNumber);
      updateStreamInUse(originalSrc, false, previousAccountNumber);

      originalSrc = newValue;

      if(newValue.startsWith('hls/')) {
        initVideoHls({video, src: newValue, middleware: middleware});
      } else {
        video.setAttribute('src', newValue);
      }
    }
  });

  return video;
}

