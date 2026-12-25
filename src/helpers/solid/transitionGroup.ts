import liteMode from '@helpers/liteMode';
import {resolveElements} from '@solid-primitives/refs';
import {createListTransition} from '@vendor/createListTransition';
import {Accessor, createEffect, createRoot, FlowComponent, JSX, onCleanup} from 'solid-js';

export const TransitionGroup: FlowComponent<{
  noWait?: Accessor<boolean>,
  transitions: WeakMap<Element, Accessor<boolean>>
}> = (props) => {
  const observeElement = (transition: Accessor<boolean>, callback: () => void) => {
    createEffect((prev) => {
      const t = transition();
      if(prev || t) {
        if(!t) {
          callback();
        }

        return true;
      }
    });
  };

  const disposers: Map<Element, () => void> = new Map();
  const exitElement = (element: Element, transition: Accessor<boolean>, callback: () => void) => {
    createRoot((dispose) => {
      disposers.set(element, dispose);

      observeElement(transition, () => {
        dispose();
        callback();
      });

      onCleanup(() => {
        if(disposers.get(element) === dispose) {
          disposers.delete(element);
        }
      });
    });
  };

  onCleanup(() => {
    disposers.forEach((dispose) => dispose());
  });

  const listTransition = createListTransition(resolveElements(() => props.children).toArray, {
    exitMethod: 'keep-relative',
    onChange: ({added, removed, finishRemoved}) => {
      for(const element of added) {
        const dispose = disposers.get(element);
        dispose?.();
      }

      if(props.noWait?.() || !liteMode.isAvailable('motion')) {
        finishRemoved(removed);
        return;
      }

      const filtered: Element[] = [];
      for(const element of removed) {
        const transition = props.transitions.get(element);
        if(!transition) {
          filtered.push(element);
          continue;
        }

        exitElement(element, transition, () => {
          finishRemoved([element]);
        });
      }

      if(filtered.length) {
        finishRemoved(filtered);
      }
    }
  }) as unknown as JSX.Element;

  return listTransition;
};
