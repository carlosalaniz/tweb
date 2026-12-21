import {createMockManagers} from '@components/popupSandbox/mockManagers';
import {openAiEditorPopup, type AiEditorSendOptions} from '@components/popups/aiEditorPopup/aiEditorPopup';
import {openCreateWithAiPopup} from '@components/popups/aiEditorPopup/createWithAiPopup';
import PopupElement from '@components/popups/indexTsx';
import deferredPromise from '@helpers/cancellablePromise';
import type {AiComposeTone, InputAiComposeTone, RichMessage, TextWithEntities} from '@layer';
import type {ComposeMessageWithAiArgs} from '@appManagers/aiTonesManager';
import rootScope from '@lib/rootScope';
import HotReloadGuard from '@lib/solidjs/hotReloadGuardProvider';
import type {LocalTextWithEntities} from '@types';
import type {AiSendStyle} from '@components/chat/aiSendStyles';

export function openAiPopupHarness(options: {
  rich: boolean,
  create?: boolean,
  scheduled?: boolean,
  sendStyle?: {saved?: AiSendStyle, refuse?: boolean},
  tones?: number,
  /** another's tone, out of the account's list, that the saved style may name */
  foreignTone?: AiComposeTone.aiComposeTone,
  /** its lookup answers only once let go (`releaseForeignTone`) */
  holdForeignTone?: boolean
}) {
  const foreignToneHeld = deferredPromise<void>();
  if(!options.holdForeignTone) foreignToneHeld.resolve();
  const controller = createMockManagers();
  const generated: TextWithEntities.textWithEntities = {
    _: 'textWithEntities', text: 'Generated text', entities: [{_: 'messageEntityBold', offset: 0, length: 9}]
  };
  const richMessage: RichMessage.richMessage = {
    _: 'richMessage', pFlags: {}, documents: [], photos: [], blocks: [
      {_: 'pageBlockHeader', text: {_: 'textPlain', text: 'Generated heading'}},
      {_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'Generated text'}}
    ]
  };
  controller.override({aiTonesManager: {
    getTones: (): AiComposeTone[] => Array.from({length: options.tones ?? 0}, (_, index) => ({
      _: 'aiComposeToneDefault', tone: 'tone' + index, emoji_id: '1', title: 'Style ' + index
    })),
    getToneOfInput: async(input: InputAiComposeTone) => {
      await foreignToneHeld;
      const tone = options.foreignTone;
      const isIt = input._ === 'inputAiComposeToneID' ? tone?.id === input.id : input._ === 'inputAiComposeToneSlug' && tone?.slug === input.slug;
      return isIt ? tone : undefined;
    },
    composeMessageWithAi: async() => {
      return {ok: true, data: {resultText: generated, resultRichMessage: options.rich ? richMessage : undefined}};
    }
  }});
  // This fixture is only imported after the no-session popup sandbox has booted.
  rootScope.managers = controller.managers;
  PopupElement.MANAGERS = controller.managers;
  const calls: Array<{action: string, value: unknown, options?: AiEditorSendOptions}> = [];
  let pending: ReturnType<typeof deferredPromise<boolean>>;
  const online = deferredPromise<boolean>();
  let onlineRequests = 0;
  const act = (action: string, value: unknown, options?: AiEditorSendOptions) => {
    calls.push({action, value, options});
    pending = deferredPromise<boolean>();
    return pending;
  };
  const callbacks = {
    peerId: 777002 as PeerId,
    onApply: (value: LocalTextWithEntities) => act('apply', value),
    onApplyRichMessage: (value: RichMessage) => act('apply-rich', value)
  };
  const {sendStyle} = options;
  if(options.create) openCreateWithAiPopup(callbacks, HotReloadGuard);
  else openAiEditorPopup({
    ...callbacks,
    text: {_: 'textWithEntities', text: 'Original draft', entities: []},
    richMessage: options.rich ? {_: 'inputRichMessage', pFlags: {}, blocks: richMessage.blocks} : undefined,
    onSend: (value, options) => act('send', value, options),
    onSendRichMessage: (value, options) => act('send-rich', value, options),
    isScheduled: options.scheduled,
    canSendWhenOnline: () => {++onlineRequests; return online;},
    ...(sendStyle ? {
      savedSendStyle: sendStyle.saved,
      onSaveSendStyle: (style: AiSendStyle | undefined) => {
        calls.push({action: 'save-style', value: style});
        return !sendStyle.refuse;
      }
    } : {})
  }, HotReloadGuard);
  return {
    state: () => {
      const composed = controller.calls.filter(({manager, method}) => manager === 'aiTonesManager' && method === 'composeMessageWithAi');
      const asked: ComposeMessageWithAiArgs = composed[composed.length - 1]?.args[0];
      // * what the last generation asked for, its tone by the editor's name for it
      return {calls, generations: composed.length, onlineRequests, asked: asked && {...asked, text: undefined as never}};
    },
    finish: (result: boolean | 'error') => {
      if(result === 'error') pending.reject(new Error('FIXTURE_SEND_FAILED'));
      else pending.resolve(result);
    },
    finishOnline: () => online.resolve(true),
    releaseForeignTone: () => foreignToneHeld.resolve()
  };
}

export type AiPopupHarness = ReturnType<typeof openAiPopupHarness>;
