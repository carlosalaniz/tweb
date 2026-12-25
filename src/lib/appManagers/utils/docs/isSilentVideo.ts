import type {Document} from '@layer';

export default function isSilentVideo(doc: Document.document) {
  return !!doc.attributes?.some((attribute) => attribute._ === 'documentAttributeVideo' && attribute.pFlags.nosound);
}
