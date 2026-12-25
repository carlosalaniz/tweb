import type {AiEditorPopupProps, AiEditorSendOptions} from '@components/popups/aiEditorPopup/aiEditorPopup';
import type {ChatInputRichMessage} from '@components/chat/inputEditor/types';
import type {LocalTextWithEntities} from '@types';
import type {AiSendStyle} from '@components/chat/aiSendStyles';

export type AiEditorSession = {
  peerId: PeerId,
  isCurrent: () => boolean,
  isScheduled?: boolean,
  clear: () => void,
  canSendWhenOnline?: () => MaybePromise<boolean>,
  send?: (text: LocalTextWithEntities, options?: AiEditorSendOptions, richMessage?: ChatInputRichMessage) => Promise<boolean>,
  sendStyle?: AiSendStyle,
  saveSendStyle?: AiEditorPopupProps['onSaveSendStyle']
};

export type AiEditorContext = {
  capture: () => AiEditorSession
};
