import type {PatchContract} from '@/plugins/sdk/contracts';

/**
 * Everything this plugin assumes about core internals. Checked against the
 * source by `src/plugins/tests/contracts.test.ts`, so an upstream rename
 * fails the tests instead of silently dropping the feature.
 */
export const AI_TRANSLATE_CONTRACTS: PatchContract[] = [{
  file: 'src/components/chat/input.ts',
  className: 'ChatInput',
  methods: [
    // patched
    'constructPeerHelpers',
    'updateSendBtn',
    // called
    'createButtonIcon',
    'isInputEmpty',
    'setInputValue',
    'sendMessage',
    'stopDictationForHandOff'
  ],
  fields: [
    'chat',
    'managers',
    'listenerSetter',
    'chatInput',
    'messageInput',
    'inputMessageContainer',
    'btnSend',
    'btnSendContainer',
    'editMsgId',
    'onUpdateSendBtn',
    'dictation'
  ]
}, {
  // the guard core puts on every send, asked before the draft is translated
  file: 'src/components/chat/dictation/index.ts',
  className: 'ComposerDictation',
  methods: ['onSendPress']
}];
