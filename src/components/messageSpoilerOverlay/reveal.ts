import SetTransition from '@components/singleTransition';
import {SPOILER_VISIBLE} from '@helpers/dom/linkPress';

const reveals = new WeakMap<HTMLElement, {deadline: number, timeout?: number, restart: () => void}>();

export function textSpoilerDeadline(element: HTMLElement) {
  return reveals.get(element)?.deadline;
}

export function stopRevealTimer(element: HTMLElement) {
  // A background tab can dispose the old overlay before the frame that transfers its deadline.
  clearTimeout(reveals.get(element)?.timeout);
}

// Show more can replace the message while the reveal is still animating.
export function beginReveal(element: HTMLElement, duration: number, showDuration: number, hide: () => void, deadline?: number) {
  stopRevealTimer(element);
  const hold = (until?: number) => {
    clearTimeout(reveal.timeout);
    reveal.deadline = until ?? Date.now() + showDuration;
    reveal.timeout = window.setTimeout(() => {
      reveals.delete(element);
      hide();
    }, reveal.deadline - Date.now());
  };
  const reveal = {
    deadline: deadline ?? Date.now() + duration + showDuration,
    timeout: 0,
    restart: () => hold()
  };
  reveals.set(element, reveal);
  return () => hold(deadline);
}

/** Opening the rest of a post late in the reveal would otherwise hide the text just asked for. */
export function restartReveal(element: HTMLElement | null) {
  if(element) reveals.get(element)?.restart();
}

export function showTextSpoiler(element: HTMLElement, animate: boolean, deadline?: number) {
  const duration = 200;
  if(animate) element.classList.add('will-change');
  SetTransition({
    element,
    className: SPOILER_VISIBLE,
    forwards: true,
    duration: deadline ? 0 : duration,
    useRafs: animate ? 2 : 0,
    onTransitionEnd: beginReveal(element, duration, 5000, () => SetTransition({
      element,
      className: SPOILER_VISIBLE,
      forwards: false,
      duration,
      onTransitionEnd: () => element.classList.remove('will-change')
    }), deadline)
  });
}
