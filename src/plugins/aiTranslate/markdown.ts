import type {MessageEntity} from '@layer';

/**
 * The composer turns `||spoiler||`, `` `code` `` and `[text](address)` into
 * formatting as they are typed, so its plain text no longer holds them. Writes
 * those markers back, for them to go through the translator and be read again
 * on send.
 */
export default function withMarkdown(text: string, entities: MessageEntity[]) {
  const opens: string[] = [], closes: string[] = [];
  const add = (entity: MessageEntity, open: string, close: string) => {
    const start = entity.offset ?? 0, end = start + (entity.length ?? 0);
    opens[start] = (opens[start] ?? '') + open;
    closes[end] = close + (closes[end] ?? '');
  };

  // outer before inner: the longer one first, and code, which holds no other, last
  const depth = (entity: MessageEntity) => entity._ === 'messageEntityCode' ? 1 : 0;
  [...entities]
  .sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0) || (b.length ?? 0) - (a.length ?? 0) || depth(a) - depth(b))
  .forEach((entity) => {
    if(entity._ === 'messageEntitySpoiler') add(entity, '||', '||');
    else if(entity._ === 'messageEntityCode') add(entity, '`', '`');
    else if(entity._ === 'messageEntityTextUrl') add(entity, '[', `](${entity.url})`);
  });

  let result = '';
  for(let i = 0; i <= text.length; ++i) {
    result += (closes[i] ?? '') + (opens[i] ?? '') + text.charAt(i);
  }

  return result;
}
