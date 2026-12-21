import type {AiComposeTone, InputAiComposeTone} from '@layer';
import type {ReadingManagers} from '@lib/managers';
import {usePopupContext} from '@components/popups/indexTsx';
import {Accessor, batch, createComputed, createMemo, createSignal} from 'solid-js';
import {createStore, SetStoreFunction} from 'solid-js/store';
import getAiComposeToneKey, {findAiComposeToneByKey} from '@appManagers/utils/aiTones/getAiComposeToneKey';
import {AiSendStyle, namesTone} from '@components/chat/aiSendStyles';
import type {ComposeMessageWithAiArgs} from '@appManagers/aiTonesManager';
import type {AiEditorPopupContextValue} from './context';

type AiEditorTonesState = 'pending' | 'ready' | 'errored';

export type AiEditorTones = {
  list: AiComposeTone[],
  setList: SetStoreFunction<AiComposeTone[]>,
  state: Accessor<AiEditorTonesState>,
  /** the tone the chat's kept style names, once found */
  keptTone: Accessor<AiComposeTone | undefined>,
  /** shown for the chat only: neither one of the account's saved tones nor theirs to manage */
  isOutOfList: (tone: AiComposeTone) => boolean,
  /**
   * The kept style's own input for a request naming its tone, in any tab: another's tone is in no list the worker has
   * (AiTonesManager looks a key up in the account's list only)
   */
  inputOf: (key: string) => InputAiComposeTone | undefined
};

/**
 * The tones the popup's tabs choose from, read once for the popup: the account's, and the tone the chat's kept style
 * names where they lack it - another's, at the end of the list as it is (tdesktop's ComposeAiChatStyle::tones). Made
 * by the first part of the popup that asks, of signals only, so no part's teardown takes it away from the others
 */
export function useAiEditorTones(context: AiEditorPopupContextValue) {
  return context.tones ??= loadAiEditorTones(context, usePopupContext().managers.aiTonesManager);
}

function loadAiEditorTones(
  {initialTones, savedSendStyle: kept}: AiEditorPopupContextValue,
  managers: ReadingManagers['aiTonesManager']
): AiEditorTones {
  const [list, setList] = createStore<AiComposeTone[]>([]);
  const [state, setState] = createSignal<AiEditorTonesState>('pending');
  const [keptTone, setKeptTone] = createSignal<AiComposeTone>();
  const [outOfList, setOutOfList] = createSignal<AiComposeTone>();
  const take = (tones: AiComposeTone[], tone?: AiComposeTone, isOutOfList?: boolean) => batch(() => {
    setList(isOutOfList && tone ? [...tones, tone] : tones);
    // * the list's own: a choice is told by identity
    const listed = tone && findAiComposeToneByKey(list, getAiComposeToneKey(tone));
    setKeptTone(() => listed);
    setOutOfList(() => isOutOfList ? listed : undefined);
    setState('ready');
  });
  // * at once when the list has the kept tone (the tones the popup came with are drawn without a wait)
  const takeList = (tones: AiComposeTone[]) => {
    const found = findAiComposeToneByKey(tones, kept?.toneNameOrId);
    if(found || !kept?.tone) return take(tones, found);
    managers.getToneOfInput(kept.tone).catch((): AiComposeTone | undefined => undefined).then((tone) => {
      take(tones, tone, !!tone && !findAiComposeToneByKey(tones, getAiComposeToneKey(tone)));
    });
  };

  if(initialTones) takeList(initialTones);
  else Promise.resolve(managers.getTones()).then(takeList, () => setState('errored'));

  return {
    list,
    setList,
    state,
    keptTone,
    isOutOfList: (tone) => !!tone && tone === outOfList(),
    inputOf: (key) => kept && key && key === kept.toneNameOrId ? kept.tone : undefined
  };
}

/**
 * The tone a tab asks for: the one chosen, or the one a kept style names, chosen once found in the tab that style opens
 * on - unless the user chooses first: it is what the tab starts with, nothing more. While it is being found the request
 * names it by its key, so the first result is the one asked for
 */
export function useKeptToneChoice(
  tones: AiEditorTones,
  kept: AiSendStyle | undefined,
  chosen: Accessor<AiComposeTone | undefined>,
  choose: (tone: AiComposeTone | undefined) => void
) {
  const [waits, setWaits] = createSignal(namesTone(kept));
  createComputed(() => {
    if(!waits() || tones.state() === 'pending') return;
    setWaits(false);
    if(tones.state() === 'ready') choose(tones.keptTone());
  });

  const key = createMemo(() => {
    const tone = chosen();
    return tone ? getAiComposeToneKey(tone) : waits() ? kept?.toneNameOrId : undefined;
  });
  return {
    request: (): Pick<ComposeMessageWithAiArgs, 'toneNameOrId' | 'tone'> => {
      const toneKey = key();
      return {
        toneNameOrId: toneKey,
        // * one named by its link alone has no key until found: asked for by its input meanwhile, not left out
        tone: toneKey ? tones.inputOf(toneKey) : waits() ? kept?.tone : undefined
      };
    },
    cancel: () => setWaits(false)
  };
}
