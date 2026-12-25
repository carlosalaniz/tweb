/** A link as a message's text draws it: an address, and the handler it opens by. */
export function makeAnchor(href: string, onclick?: string) {
  const element = document.createElement('a');
  element.href = href;
  if(onclick) element.setAttribute('onclick', onclick);
  return element;
}
