import {TextWithEntities} from '@layer';
import parseEntities from '@lib/richTextProcessor/parseEntities';


export type ExtractEmojiFromFilterTitleResult = {
  text: TextWithEntities.textWithEntities;
  docId?: DocId;
  emoji?: string;
};

function canBeRemoved(len: number, offset: number, length: number) {
  return offset === 0 || offset + length === len;
}

export default function extractEmojiFromFilterTitle(textWithEntities: TextWithEntities.textWithEntities): ExtractEmojiFromFilterTitleResult {
  const {text, entities} = textWithEntities;

  const emojis = entities.filter(entity => entity._ === 'messageEntityCustomEmoji');
  const otherEmojis = parseEntities(text).filter(entity => entity._ === 'messageEntityEmoji');
  const includedEmojis = emojis.length ? emojis : otherEmojis;
  const [emojiEntity] = includedEmojis;

  if(
    includedEmojis.length !== 1 ||
    emojiEntity.offset === undefined ||
    emojiEntity.length === undefined ||
    !canBeRemoved(text.length, emojiEntity.offset, emojiEntity.length)
  ) return {
    text: textWithEntities
  };

  const {offset, length} = emojiEntity;
  const resultingTextWithEntities: TextWithEntities.textWithEntities = {
    _: 'textWithEntities',
    text: (text.slice(0, offset) + text.slice(offset + length)).trim(),
    entities: []
  };

  let docId: DocId | undefined;
  let emoji: string | undefined;

  if(emojiEntity._ === 'messageEntityCustomEmoji') docId = emojiEntity.document_id;
  if(emojiEntity._ === 'messageEntityEmoji') emoji = text.slice(offset, offset + length);

  return {
    text: resultingTextWithEntities,
    docId,
    emoji
  };
}
