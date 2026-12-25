import {RichMessage, TextWithEntities} from '@layer';
import {LangPackKey} from '@lib/langPack';
import {Accessor, batch, createComputed, createContext, createSignal, onCleanup, Setter, useContext} from 'solid-js';
import type {AiEditorActionResult, AiEditorPopupProps} from '@components/popups/aiEditorPopup/aiEditorPopup';
import type {ComposeMessageWithAiArgs} from '@appManagers/aiTonesManager';
import type {AiSendStyle} from '@components/chat/aiSendStyles';
import type {AiEditorTones} from './tones';

export type AiEditorPrimaryAction = {
  disabled: Accessor<boolean>;
  langKey: LangPackKey;
  onClick: () => void;
};

export type AiEditorPopupContextValue = AiEditorPopupProps & {
  actionPending: Accessor<boolean>;
  promptTextSignal: [Accessor<string>, Setter<string>];
  primaryActionSignal: [Accessor<AiEditorPrimaryAction | undefined>, Setter<AiEditorPrimaryAction | undefined>];
  resultTextSignal: [Accessor<TextWithEntities | undefined>, Setter<TextWithEntities | undefined>];
  resultRichMessageSignal: [Accessor<RichMessage | undefined>, Setter<RichMessage | undefined>];
  requestSignal: [Accessor<ComposeMessageWithAiArgs | undefined>, Setter<ComposeMessageWithAiArgs | undefined>];
  showSavedSendStyle: boolean;
  tones?: AiEditorTones;
  choosingByUser?: boolean;
};

export function useAiEditorRequest(context: AiEditorPopupContextValue, args: () => ComposeMessageWithAiArgs) {
  const [, setRequest] = context.requestSignal;
  createComputed(() => {
    setRequest(args());
    onCleanup(() => setRequest());
  });
}

/**
 * A choice the user makes in the editor: the chat follows only these (tdesktop's updateChatStyleChoice(byUser)), never
 * what the popup finds or fails to find by itself. Told until the update it is made in ends, its effects run: one made
 * in an update already running (a batch of requestRAF's) has them run only at that update's end
 */
export function chooseByUser(context: AiEditorPopupContextValue, choose: () => void) {
  context.choosingByUser = true;
  try {
    batch(choose);
  } finally {
    queueMicrotask(() => context.choosingByUser = false);
  }
}

export function takeSavedSendStyle(context: AiEditorPopupContextValue, isOfTab: (style: AiSendStyle) => boolean) {
  const style = context.savedSendStyle;
  if(!style || !context.showSavedSendStyle || !isOfTab(style)) return;
  context.showSavedSendStyle = false;
  return style;
}

export function createAiEditorPopupContextValue(
  props: AiEditorPopupProps,
  close: VoidFunction,
  lifecycle: {isActive: () => boolean, onError: (error: unknown) => void}
): AiEditorPopupContextValue {
  const [actionPending, setActionPending] = createSignal(false);
  function wrapAction<T extends unknown[]>(action: (...args: T) => AiEditorActionResult): (...args: T) => Promise<boolean>;
  function wrapAction<T extends unknown[]>(action: ((...args: T) => AiEditorActionResult) | undefined): ((...args: T) => Promise<boolean>) | undefined;
  function wrapAction<T extends unknown[]>(action: ((...args: T) => AiEditorActionResult) | undefined) {
    if(!action) return undefined;
    const fn = action;
    return async(...args: T) => {
      if(!lifecycle.isActive() || actionPending()) return false;
      setActionPending(true);
      try {
        const applied = await fn(...args);
        if(!lifecycle.isActive()) return false;
        if(applied === false) return false;
        close();
        return true;
      } catch(error) {
        if(lifecycle.isActive()) lifecycle.onError(error);
        return false;
      } finally {
        setActionPending(false);
      }
    };
  }

  return {
    ...props,
    actionPending,
    initialTones: props.initialTones,
    onApply: wrapAction(props.onApply),
    onApplyRichMessage: wrapAction(props.onApplyRichMessage),
    onSend: wrapAction(props.onSend),
    onSendRichMessage: wrapAction(props.onSendRichMessage),
    promptTextSignal: createSignal(''),
    primaryActionSignal: createSignal<AiEditorPrimaryAction>(),
    resultTextSignal: createSignal<TextWithEntities>(),
    resultRichMessageSignal: createSignal<RichMessage>(),
    requestSignal: createSignal<ComposeMessageWithAiArgs>(),
    showSavedSendStyle: true
  };
}

export const AiEditorPopupContext = createContext<AiEditorPopupContextValue>();

export const useAiEditorPopupContext = () => {
  const context = useContext(AiEditorPopupContext);
  if(!context) {
    throw new Error('useAiEditorPopupContext must be used inside AiEditorPopupContext.Provider');
  }
  return context;
};
