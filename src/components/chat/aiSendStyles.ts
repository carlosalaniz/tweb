import type {AiChatStyleRequest, ComposeMessageWithAiArgs} from '@appManagers/aiTonesManager';
import {AiChatStyle, isSameAiComposeTone} from '@appManagers/utils/aiTones/aiChatStyle';
import {getInputAiComposeToneKey} from '@appManagers/utils/aiTones/getAiComposeToneKey';
import type {MessageEntity} from '@layer';
import LETTER_REG_EXP from '@helpers/string/letterRegExp';
import I18n from '@lib/langPack';
import {getEnhanceLanguageName} from '@components/chat/dictation/enhance/styles';
import parseEntities from '@lib/richTextProcessor/parseEntities';

/** The request a chat rewrites every message it sends with, the server keeping it for the chat (AiTonesManager.setChatStyle) */
export type AiSendStyle = AiChatStyleRequest & {
  toneTitle?: string
};

const REQUEST_KEYS: Array<keyof AiChatStyleRequest> = ['toneNameOrId', 'proofRead', 'translateTo', 'emojify'];

/** The Prompt chip chosen, a prompt written or not (the style tab asks for an empty one then) */
export function asksPrompt(request: ComposeMessageWithAiArgs | undefined) {
  return request?.customPrompt !== undefined;
}

/** Nothing for a prompt: the server keeps none */
export function getAiSendStyleOfRequest(request: ComposeMessageWithAiArgs | undefined, toneTitle?: string): AiSendStyle | undefined {
  if(!request || asksPrompt(request)) return;
  let style: AiSendStyle | undefined;
  for(const key of REQUEST_KEYS) {
    const value = request[key];
    if(value) (style ??= {})[key] = value as never;
  }

  // * the tone as the chat's style names it, where the request has it: another's may be in no list
  if(style?.toneNameOrId && request.tone) style.tone = request.tone;
  if(style?.toneNameOrId && toneTitle) style.toneTitle = toneTitle;
  return style;
}

export function getAiSendStyleOfChatStyle({style, toneKey, toneTitle}: AiChatStyle): AiSendStyle {
  const {tone} = style;
  return {
    // * a copy: the state's mirror changes the stored one in place, and a send compares the one it asked with
    tone: tone && {...tone},
    toneNameOrId: toneKey ?? (tone ? getInputAiComposeToneKey(tone) : undefined),
    toneTitle,
    translateTo: style.to_lang,
    emojify: style.pFlags.emojify,
    proofRead: style.pFlags.proofread
  };
}

export const namesTone = (style: AiSendStyle | undefined) => !!(style?.tone || style?.toneNameOrId);

/** By what is asked; by the tones themselves where both have one: one by its link may be named only once it is found */
export function isSameAiSendStyle(a: AiSendStyle | undefined, b: AiSendStyle | undefined) {
  if(!a || !b) return !a === !b;
  if(namesTone(a) !== namesTone(b)) return false;
  const byTones = !!(a.tone && b.tone);
  return REQUEST_KEYS.every((key) => (byTones && key === 'toneNameOrId') || (a[key] || undefined) === (b[key] || undefined)) &&
    (!a.tone || !b.tone || isSameAiComposeTone(a.tone, b.tone));
}

/** The editor's tab a request is made on: a tone with a fix is a style's, as tdesktop opens it */
export function getAiSendStyleTab(style: AiSendStyle | undefined): 'translate' | 'style' | 'fix' {
  if(style?.translateTo) return 'translate';
  return style?.proofRead && !namesTone(style) && !style.emojify ? 'fix' : 'style';
}

// * what the parser finds that nothing rewrites, and that takes the rest of its word with it: a link (the parser stops
// * a long one short), an email, a bot command
type CuttingEntity = MessageEntity.messageEntityUrl | MessageEntity.messageEntityEmail | MessageEntity.messageEntityBotCommand;
const CUTTING_ENTITIES: Set<MessageEntity['_']> = new Set([
  'messageEntityUrl',
  'messageEntityEmail',
  'messageEntityBotCommand'
]);
// * a link the parser does not take at all: from a scheme or `www.` at a word's start, past what opens it (a bracket)
const LINK_START_REG_EXP = /^(?:[a-z][\w+.-]*:\/\/|www\.)/i;
const OPENING_REG_EXP = /^[^\p{L}\p{N}@#$]+/u;
const WORD_CHARACTER_REG_EXP = /[\p{L}\p{M}\p{N}_\u200c\u200d]/u;
const TAG_SIGNS = new Set(['@', '#', '$']);

function withoutTags(word: string) {
  let rest = '', afterWordCharacter = false, inTag = false;
  for(const character of word) {
    const isWordCharacter = WORD_CHARACTER_REG_EXP.test(character);
    if(inTag && isWordCharacter) continue;
    inTag = !afterWordCharacter && TAG_SIGNS.has(character);
    if(!inTag) rest += character;
    afterWordCharacter = isWordCharacter;
  }

  return rest;
}

/** Word by word, once over the text: in doubt a message goes as written */
export function hasTextToRewrite(text: string) {
  const trimmed = text.trim();
  if(!trimmed) return false;
  const entities = parseEntities(trimmed)
  .filter((entity): entity is CuttingEntity => CUTTING_ENTITIES.has(entity._))
  .sort((a, b) => a.offset - b.offset);
  if(entities[0]?._ === 'messageEntityBotCommand' && !entities[0].offset) return false;

  let rest = '', next = 0;
  for(const {0: word, index: start} of trimmed.matchAll(/\S+/g)) {
    if(LINK_START_REG_EXP.test(word.replace(OPENING_REG_EXP, ''))) continue;
    const end = start + word.length;
    while(next < entities.length && entities[next].offset + entities[next].length <= start) ++next;
    const nextEntity = entities[next];
    const cut = nextEntity && nextEntity.offset < end ? nextEntity : undefined;
    rest += withoutTags(cut ? word.slice(0, Math.max(0, cut.offset - start)) : word) + ' ';
  }

  return LETTER_REG_EXP.test(rest);
}

export function formatAiSendStyleLabel(style: AiSendStyle): string {
  let label: string | undefined;
  // * a tone is named by its title only: one another device chose may not have been found yet. A language may be one
  // * another client chose and this one's pack has no name for
  const language = style.translateTo && getEnhanceLanguageName(style.translateTo);
  // * a title of its author's, in a direction of its own: isolated, so that it does not reorder the words around it
  const toneTitle = style.toneTitle && '\u2068' + style.toneTitle + '\u2069';
  if(toneTitle && language) {
    label = I18n.format('AiEditor.ApplyOnSend.Label.StyledTranslate', true, [toneTitle, language]);
  } else if(toneTitle) {
    label = I18n.format('AiEditor.ApplyOnSend.Label.Style', true, [toneTitle]);
  } else if(language) {
    label = I18n.format('AiEditor.ApplyOnSend.Label.Translate', true, [language]);
  } else if(style.proofRead) {
    label = I18n.format('AiEditor.ApplyOnSend.Label.Fix', true);
  }

  if(style.emojify) {
    return label ?
      I18n.format('AiEditor.ApplyOnSend.Label.WithEmoji', true, [label]) :
      I18n.format('Emoji', true);
  }

  return label ?? I18n.format('AiEditor.Title', true);
}
