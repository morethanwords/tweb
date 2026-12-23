/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {attachClickEvent} from '@helpers/dom/clickEvent';
import cancelEvent from '@helpers/dom/cancelEvent';
import I18n from '@lib/langPack';

/** The link keeps its href (a real link for AT) but is not followed: `#column-center` would land in `location.hash`, the app's deep-link route, and open a NaN peer. The click is cancelled and focus moved to the target. */
export function attachSkipToContent(link: HTMLElement, target: HTMLElement) {
  // It ships `hidden`, because index.html is served before the language pack:
  // an empty link left in the tab order is itself a violation (axe `link-name`),
  // and there is nothing to skip to until the chat UI exists. Name it, then show it.
  link.append(I18n.format('AccDescr.SkipToConversation', true));
  link.hidden = false;
  target.tabIndex = -1;

  return attachClickEvent(link, (e) => {
    cancelEvent(e);
    target.focus();
  });
}

/** index.html is served before the language pack, so landmark names are plain attributes re-applied whenever the language changes. */
export function setLandmarkLabels(navigation: HTMLElement, complementary: HTMLElement) {
  navigation?.setAttribute('aria-label', I18n.format('AccDescr.ChatList', true));
  complementary?.setAttribute('aria-label', I18n.format('AccDescr.ChatInfo', true));
}
