// A rich text's `#name` arrives normalized with a protocol (`https://#name`).
const FRAGMENT_HREF_RE = /^(?:[a-z]+:\/\/)?(#[^#?]+)$/i;

/** The `#name` a link to a place on its own page points at, as its `href` attribute is written. */
export function getFragmentOfHref(href: string) {
  return href?.match(FRAGMENT_HREF_RE)?.[1];
}
