import {Accessor, createComputed, createContext, createMemo, createSignal, onCleanup, onMount, untrack, useContext} from 'solid-js';
import {TextWithEntities} from '@layer';
import type {
  MessageTextRevealCoordinator,
  MessageTextRevealLeaf
} from '@components/chat/bubbleParts/solidMessageText';

export type MessageTextRevealLeafBinding = {
  leaf: MessageTextRevealLeaf,
  ready: Accessor<boolean>
};

export type RevealVisibilityTracker = {
  register: (visible: Accessor<boolean>) => void
};

export const RevealVisibilityContext = createContext<RevealVisibilityTracker>();

// Hide streaming blocks/list items (and their bullets/margins) until at least one text leaf inside starts revealing.
export function createRevealVisibilityScope(
  coordinator?: MessageTextRevealCoordinator,
  keepVisible?: Accessor<boolean>
) {
  // Skip tracking entirely for already finalized history messages so they pay no streaming overhead.
  if(!coordinator || untrack(coordinator.phase) === 'final') return;
  const parent = useContext(RevealVisibilityContext);
  const [total, setTotal] = createSignal(0);
  const [revealed, setRevealed] = createSignal(0);
  const hidden = createMemo(() => (
    coordinator.phase() !== 'final' &&
    !keepVisible?.() &&
    total() > 0 &&
    revealed() === 0
  ));
  const register = (visible: Accessor<boolean>) => {
    parent?.register(visible);
    setTotal((count) => count + 1);
    let shown = false;
    createComputed(() => {
      const next = visible();
      if(next === shown) return;
      shown = next;
      setRevealed((count) => count + (next ? 1 : -1));
    });
    onCleanup(() => {
      setTotal((count) => count - 1);
      if(shown) setRevealed((count) => count - 1);
    });
  };
  return {tracker: {register}, hidden};
}

export default function createMessageTextRevealLeafBinding(options: {
  coordinator?: MessageTextRevealCoordinator,
  value: Accessor<TextWithEntities>,
  element?: Accessor<HTMLElement | undefined>
}): MessageTextRevealLeafBinding | undefined {
  const coordinator = options.coordinator;
  if(!coordinator) return;

  const tracker = useContext(RevealVisibilityContext);
  const leaf = coordinator.registerLeaf(!!tracker);
  const updateGeneration = createMemo(() => (
    leaf.update(options.value())
  ));

  const ready = createMemo(() => {
    return leaf.appliedGeneration() >= updateGeneration();
  });

  if(tracker && leaf.reached) {
    tracker.register(leaf.reached);
  }

  onMount(() => leaf.setElement(options.element?.()));
  onCleanup(() => leaf.dispose());
  return {leaf, ready};
}
