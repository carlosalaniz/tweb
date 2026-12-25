import onCanvasRestored, {isCanvasContextLost} from '@helpers/canvas/onCanvasRestored';
import {placeCoverAtMiddle} from '@helpers/canvas/getCoverCrop';
import {afterQuietPeriod} from '@helpers/schedulers/debounce';
import whenIdle from '@helpers/schedulers/whenIdle';
import type ChatBackgroundGradientRenderer from '@components/chat/gradientRenderer';
import type ChatBackgroundPatternRenderer from '@components/chat/patternRenderer';
import styles from '@components/chat/bubbles/chatBackground.module.scss';

// Chromium repeats the viewport-sized soft-light pass on every scroll frame. Limit the
// extra RGBA picture to 32 MiB; use the live layers during motion and on larger screens.
const MAX_PIXELS = 32 * 1024 * 1024 / 4;

export default function cachePattern(
  gradient: HTMLCanvasElement,
  pattern: HTMLCanvasElement,
  gradientRenderer: ChatBackgroundGradientRenderer,
  patternRenderer: ChatBackgroundPatternRenderer
) {
  const canvas = pattern.ownerDocument.createElement('canvas');
  canvas.className = styles.CanvasCommon;
  const opacity = Number(pattern.style.getPropertyValue('--opacity-max') || 1);
  let cancel: VoidFunction | undefined;

  const live = () => {
    cancel?.();
    cancel = undefined;
    if(!canvas.parentElement) return;
    gradient.style.visibility = pattern.style.visibility = '';
    canvas.remove();
    // Chromium may not restore a lost context on a zero-size canvas.
    if(!isCanvasContextLost(canvas)) canvas.width = 0;
  };

  const draw = () => {
    cancel = undefined;
    const {width, height} = pattern;
    if(!width || !height || width * height > MAX_PIXELS || !pattern.isConnected ||
      isCanvasContextLost(pattern) || isCanvasContextLost(gradient)) return;

    const ctx = canvas.getContext('2d', {alpha: false});
    if(!ctx || ctx.isContextLost()) return;
    canvas.width = width;
    canvas.height = height;

    // Match .GradientCanvas's 150% height and centred object-fit: cover.
    const box = placeCoverAtMiddle(gradient.width, gradient.height, width, height * 1.5);
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(gradient, box.x, box.y - height / 4, box.width, box.height);
    ctx.globalAlpha = Math.min(1, opacity);
    ctx.globalCompositeOperation = 'soft-light';
    if(pattern.classList.contains(styles.DarkPatternInvert)) ctx.filter = 'invert(1)';
    ctx.drawImage(pattern, 0, 0);
    pattern.after(canvas);
    gradient.style.visibility = pattern.style.visibility = 'hidden';
  };

  const invalidate = () => {
    afterResize.clearTimeout();
    afterMotion.clearTimeout();
    live();
  };
  const refresh = () => {
    invalidate();
    if(!gradientRenderer.animating) cancel = whenIdle(draw, {win: pattern.ownerDocument.defaultView ?? undefined});
  };
  const afterResize = afterQuietPeriod(refresh, 150);
  // Rebuilding between consecutive sends cost more than leaving the layers live
  // (21% more CPU at one send every 1.5 s on a 2× software compositor).
  const afterMotion = afterQuietPeriod(refresh, 2000);
  gradientRenderer.onBackgroundChange = () => {
    invalidate();
    if(!gradientRenderer.animating) afterMotion();
  };
  patternRenderer.setDrawListener(pattern, () => {
    live();
    afterResize();
  });
  // The box changes at once, but the pattern is drawn for it only when its picture is loaded again: meanwhile the layers show, each fitted by
  // its own rule, no rebuild pending from before may run, and the draw above builds the cache again. Captured, so that it runs ahead of the
  // pattern's own resize listener, whose drawing (at once while the picture is kept) asks for that rebuild. Capturing, it also hears a <video>'s
  // own resize, which redraws no pattern.
  const win = pattern.ownerDocument.defaultView;
  const onResize = (event: Event) => {
    if(event.target === win) invalidate();
  };
  win?.addEventListener('resize', onResize, true);
  canvas.addEventListener('contextlost', live);
  const stopRestoring = onCanvasRestored([canvas], refresh);
  // Defer the initial blend until the wallpaper swap or chat transition settles.
  afterMotion();

  return () => {
    gradientRenderer.onBackgroundChange = undefined;
    patternRenderer.setDrawListener(pattern, undefined);
    stopRestoring();
    win?.removeEventListener('resize', onResize, true);
    canvas.removeEventListener('contextlost', live);
    invalidate();
  };
}
