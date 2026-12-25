import {resolveFirst} from '@solid-primitives/refs';
import {createEffect, JSX, onCleanup} from 'solid-js';
import ripple from '@components/ripple';

export interface RippleProps {
  children: JSX.Element
}

export const Ripple = (props: RippleProps) => {
  const element = resolveFirst(() => props.children);
  createEffect(() => {
    const el = element() as HTMLElement | undefined;
    const ret = el && ripple(el);
    if(!ret) return;
    onCleanup(() => {
      ret.dispose();
      ret.element.remove();
    });
  });

  return props.children;
};
