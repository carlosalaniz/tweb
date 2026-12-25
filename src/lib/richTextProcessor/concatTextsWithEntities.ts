import {MessageEntity, TextWithEntities} from '@layer';

export function concatTextsWithEntities<T extends {text: string, entities?: MessageEntity[]}>(items: T[]) {
  const result: TextWithEntities.textWithEntities = {
    _: 'textWithEntities',
    text: '',
    entities: []
  };

  for(const item of items) {
    const entities = item.entities?.map(entity => ({
      ...entity, offset: (entity.offset ?? 0) + result.text.length
    })) ?? [];

    result.entities.push(...entities);

    result.text += item.text;
  }

  return result;
}
