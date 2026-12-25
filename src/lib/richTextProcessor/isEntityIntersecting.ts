import {MessageEntity} from '@layer';

export default function isEntityIntersecting(entity1: MessageEntity, entity2: MessageEntity) {
  const {offset: offset1, length: length1} = entity1;
  const {offset: offset2, length: length2} = entity2;
  if(offset1 === undefined || length1 === undefined || offset2 === undefined || length2 === undefined) {
    return false;
  }

  return offset1 < offset2 + length2 && offset1 + length1 > offset2;
}
