/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import applyWithoutTransition from '@helpers/dom/applyWithoutTransition';
import {computeRanges, TextHighlightMatch} from '@helpers/dom/textHighlight';

export const DETAILS_CONTENT_CLASS = 'iv-details-content';

export type DetailsControls = {
  isOpen: () => boolean,
  setOpen: (open: boolean) => void
};

const registry: WeakMap<HTMLElement, DetailsControls> = new WeakMap();

export function registerDetails(content: HTMLElement, controls: DetailsControls) {
  registry.set(content, controls);
}

// With `instantly`, geometry must be final on return because callers measure it immediately for scrolling and highlighting.
function openDetails(contents: HTMLElement[], instantly?: boolean) {
  const opening = contents.filter((content) => {
    const controls = registry.get(content);
    return controls && !controls.isOpen();
  });
  if(!opening.length) {
    return false;
  }

  const open = () => opening.forEach((content) => registry.get(content).setOpen(true));
  if(instantly) {
    applyWithoutTransition(opening, open);
  } else {
    open();
  }

  return true;
}

function getDetailsAncestors(node: Node) {
  const contents: HTMLElement[] = [];
  let element = node instanceof HTMLElement ? node : node.parentElement;
  while(element = element?.closest<HTMLElement>(`.${DETAILS_CONTENT_CLASS}`)) {
    contents.push(element);
    element = element.parentElement;
  }

  return contents;
}

export function expandDetailsAncestors(element: Node, instantly?: boolean) {
  return openDetails(getDetailsAncestors(element), instantly);
}

export function expandDetailsInRange(range: Range, instantly?: boolean) {
  const common = range.commonAncestorContainer;
  const contents = getDetailsAncestors(common);
  if(common instanceof Element) {
    common.querySelectorAll<HTMLElement>(`.${DETAILS_CONTENT_CLASS}`).forEach((content) => {
      if(range.intersectsNode(content)) {
        contents.push(content);
      }
    });
  }

  return openDetails(contents, instantly);
}

export function expandTextMatchDetails(container: HTMLElement, match: TextHighlightMatch, skip?: string) {
  if(!container.querySelector(`.${DETAILS_CONTENT_CLASS}`)) {
    return false;
  }

  const [range] = computeRanges(container, match, skip);
  return range ? expandDetailsInRange(range, true) : false;
}
