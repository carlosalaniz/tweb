/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {attachClickEvent} from '@helpers/dom/clickEvent';
import cancelEvent from '@helpers/dom/cancelEvent';
import {_i18n, i18n} from '@lib/langPack';

/** The link keeps its href (a real link for AT) but is not followed: `#column-center` would land in `location.hash`, the app's deep-link route, and open a NaN peer. The click is cancelled and focus moved to the target. */
export function attachSkipToContent(link: HTMLElement, target: HTMLElement) {
  // It ships `hidden`, because index.html is served before the language pack:
  // an empty link left in the tab order is itself a violation (axe `link-name`),
  // and there is nothing to skip to until the chat UI exists. Name it, then show it.
  link.append(i18n('AccDescr.SkipToConversation'));
  link.hidden = false;
  target.tabIndex = -1;

  return attachClickEvent(link, (e) => {
    cancelEvent(e);
    target.focus();
  });
}

/** index.html is served before the language pack, so landmark names are attached here rather than in HTML. */
export function setLandmarkLabels(navigation: HTMLElement, complementary: HTMLElement) {
  if(navigation) _i18n(navigation, 'AccDescr.ChatList', undefined, 'aria-label');
  if(complementary) _i18n(complementary, 'AccDescr.ChatInfo', undefined, 'aria-label');
}
