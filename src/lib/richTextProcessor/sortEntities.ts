import {MessageEntity} from '@layer';

export function compareEntities(a: Pick<MessageEntity, 'offset' | 'length'>, b: Pick<MessageEntity, 'offset' | 'length'>) {
  return ((a.offset ?? 0) - (b.offset ?? 0)) || ((b.length ?? 0) - (a.length ?? 0));
}

export default function sortEntities(entities: MessageEntity[]) {
  entities.sort(compareEntities);
}
