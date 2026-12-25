import {SVG_NS} from '@helpers/dom/namespaces';

export default function createSvgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes?: Record<string, string>,
  doc: Document = document
): SVGElementTagNameMap[K] {
  const element = doc.createElementNS(SVG_NS, tag);
  if(attributes) {
    for(const [name, value] of Object.entries(attributes)) {
      element.setAttribute(name, value);
    }
  }
  return element;
}
