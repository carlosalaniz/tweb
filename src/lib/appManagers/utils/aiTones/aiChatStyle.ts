import type {InputAiComposeStyle, InputAiComposeTone} from '@layer';
import {getInputAiComposeToneKey} from '@appManagers/utils/aiTones/getAiComposeToneKey';

/**
 * A chat's "Always use in this chat" request as the server keeps it (`aicompose.setChatStyle`, read from the chat's
 * drafts), with the editor's name for its tone (getAiComposeToneKey) and the tone's title once they are known
 */
export type AiChatStyle = {
  style: InputAiComposeStyle.inputAiComposeStyle,
  toneKey?: string,
  toneTitle?: string
};

/** The server reads a style that asks for nothing as none */
export function isEmptyAiComposeStyle(style: InputAiComposeStyle | undefined) {
  return !style || (!style.tone && !style.to_lang && !style.pFlags.emojify && !style.pFlags.proofread);
}

export function isSameAiComposeTone(a: InputAiComposeTone | undefined, b: InputAiComposeTone | undefined) {
  if(!a || !b || a._ !== b._) return !a && !b;
  switch(a._) {
    case 'inputAiComposeToneSlug': return a.slug === (b as typeof a).slug;
    case 'inputAiComposeToneSingleUse': return a.custom_prompt === (b as typeof a).custom_prompt;
    default: return getInputAiComposeToneKey(a) === getInputAiComposeToneKey(b);
  }
}

/** By what it asks for: the server's copy carries its flags, one made here does not */
export function isSameAiComposeStyle(a: InputAiComposeStyle | undefined, b: InputAiComposeStyle | undefined) {
  if(!a || !b || isEmptyAiComposeStyle(a) || isEmptyAiComposeStyle(b)) return isEmptyAiComposeStyle(a) === isEmptyAiComposeStyle(b);
  return (a.to_lang || undefined) === (b.to_lang || undefined) &&
    !a.pFlags.emojify === !b.pFlags.emojify &&
    !a.pFlags.proofread === !b.pFlags.proofread &&
    isSameAiComposeTone(a.tone, b.tone);
}
