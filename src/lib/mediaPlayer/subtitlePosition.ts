import Modes from '@config/modes';
import {centerX, centerY} from '@helpers/dom/boxGeometry';
import cancelEvent from '@helpers/dom/cancelEvent';
import clamp from '@helpers/number/clamp';
import I18n from '@lib/langPack';

export function resetSubtitlePosition(layer: HTMLElement) {
  layer.style.removeProperty('--subtitle-x');
  layer.style.removeProperty('--subtitle-y');
}

export function createSubtitleCaption(layer: HTMLElement, signal: AbortSignal) {
  const caption = layer.ownerDocument.createElement('div');
  caption.className = 'ckin__subtitles ckin__controls';
  caption.dir = 'auto';
  layer.append(caption);

  // Keep the bottom centre anchored as the words wrap or the player goes fullscreen.
  // Measure once per gesture, including the offset the controls have already applied.
  const begin = (snap = 0) => {
    const box = layer.getBoundingClientRect();
    const text = caption.getBoundingClientRect();
    const x = centerX(text) - box.left;
    const y = centerY(text) - box.top;
    const align = (center: number, length: number) => Math.abs(center - length / 2) <= snap ? length / 2 : center;
    return (dx: number, dy: number) => {
      const cx = clamp(align(x + dx, box.width), text.width / 2, box.width - text.width / 2);
      const bottom = clamp(align(y + dy, box.height) + text.height / 2, text.height, box.height);
      layer.style.setProperty('--subtitle-x', `${cx / box.width * 100}cqw`);
      layer.style.setProperty('--subtitle-y', `${bottom / box.height * 100}cqh`);
    };
  };
  let drag: ((event: PointerEvent) => void) | undefined;
  caption.addEventListener('pointerdown', (event) => {
    if(!event.isPrimary || event.button) return;
    const move = begin(12);
    caption.setPointerCapture(event.pointerId);
    drag = (e) => move(e.clientX - event.clientX, e.clientY - event.clientY);
    caption.classList.add('is-dragging');
  }, {signal});
  caption.addEventListener('pointermove', (e) => {
    if(caption.hasPointerCapture(e.pointerId)) drag?.(e);
  }, {signal});
  caption.addEventListener('lostpointercapture', () => {
    drag = undefined;
    caption.classList.remove('is-dragging');
  }, {signal});
  if(Modes.a11y) {
    caption.tabIndex = 0;
    caption.setAttribute('role', 'group');
    caption.setAttribute('aria-label', I18n.format('Video.Subtitles', true));
    caption.setAttribute('aria-description', I18n.format('Video.Subtitles.Move', true));
    caption.addEventListener('keydown', (event) => {
      if(event.ctrlKey || event.altKey || event.metaKey) return;
      const dx = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      const dy = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
      if(!dx && !dy) return;
      cancelEvent(event);
      begin()(dx * 10, dy * 10);
    }, {signal});
  }
  return caption;
}
