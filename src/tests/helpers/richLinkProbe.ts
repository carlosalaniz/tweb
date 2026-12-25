import wrapTelegramRichText from '@lib/richTextProcessor/wrapTelegramRichText';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';
import type {PageBlock, RichText} from '@layer';

export function makeTextUrlProbeBlock(url: string, webpageId: string | number, text = 'probe'): PageBlock.pageBlockParagraph {
  const textUrl: RichText.textUrl = {
    _: 'textUrl',
    text: {_: 'textPlain', text},
    url,
    webpage_id: webpageId
  };
  return {_: 'pageBlockParagraph', text: textUrl};
}

export function renderTextUrlVerdict(block: PageBlock) {
  const text = (block as PageBlock.pageBlockParagraph).text;
  const {entities} = wrapTelegramRichText(text);
  const entity: any = entities?.find((e) => e._ === 'messageEntityTextUrl');
  if(!entity) {
    return {safe: undefined as unknown as boolean, href: undefined as unknown as string, onclick: undefined as unknown as string};
  }
  const wrapped = wrapUrl(entity.url, entity.safe);
  return {safe: !!entity.safe, href: wrapped.url, onclick: wrapped.onclick};
}
