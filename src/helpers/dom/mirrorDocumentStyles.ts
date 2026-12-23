/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import cssRulesToText from '@helpers/dom/cssRulesToText';

/** Clones every stylesheet from `source` into the blank Document PiP `target` and keeps them live (style/link changes, the `<html>` class and inline style, the `<body>` class). Sheets are mapped per source node, so unchanged ones are never re-created and theme updates don't flash. Returns a disposer. */
export default function mirrorDocumentStyles(source: Document, target: Document): () => void {
  const mirrored = new Map<Node, HTMLStyleElement | HTMLLinkElement>();

  const syncSheets = () => {
    const seen = new Set<Node>();

    for(const sheet of Array.from(source.styleSheets)) {
      const owner = sheet.ownerNode;
      if(!owner) continue;
      seen.add(owner);

      let node = mirrored.get(owner);
      let cssText: string | undefined;
      try {
        cssText = cssRulesToText(sheet.cssRules);
      } catch{
        // Cross-origin sheet — cssRules throws. Re-link it by href instead of inlining.
      }

      if(cssText !== undefined) {
        if(!node || node.tagName !== 'STYLE') {
          node?.remove();
          node = target.createElement('style');
          mirrored.set(owner, node);
          target.head.append(node);
        }
        if(sheet.media?.mediaText) node.media = sheet.media.mediaText;
        if(node.textContent !== cssText) node.textContent = cssText;
      } else {
        const href = (sheet.ownerNode as HTMLLinkElement).href;
        if(!href) continue;
        if(!node || node.tagName !== 'LINK') {
          node?.remove();
          node = target.createElement('link');
          (node as HTMLLinkElement).rel = 'stylesheet';
          mirrored.set(owner, node);
          target.head.append(node);
        }
        if(sheet.media?.mediaText) node.media = sheet.media.mediaText;
        if((node as HTMLLinkElement).href !== href) (node as HTMLLinkElement).href = href;
      }
    }

    for(const [owner, node] of mirrored) {
      if(!seen.has(owner)) {
        node.remove();
        mirrored.delete(owner);
      }
    }
  };

  const copyAttributes = (from: Element, to: Element, names: string[]) => {
    for(const name of names) {
      const value = from.getAttribute(name);
      if(value === null) to.removeAttribute(name);
      else if(to.getAttribute(name) !== value) to.setAttribute(name, value);
    }
  };

  const syncRoot = () => copyAttributes(source.documentElement, target.documentElement, ['class', 'style', 'dir', 'lang']);
  const syncBody = () => copyAttributes(source.body, target.body, ['class']);

  syncSheets();
  syncRoot();
  syncBody();

  let scheduled = false;
  const scheduleSheets = () => {
    if(scheduled) return;
    scheduled = true;
    Promise.resolve().then(() => {
      scheduled = false;
      syncSheets();
    });
  };

  // textContent of an existing <style> mutates as a childList change on that descendant.
  const headObserver = new MutationObserver(scheduleSheets);
  headObserver.observe(source.head, {childList: true, subtree: true, characterData: true});

  const rootObserver = new MutationObserver(syncRoot);
  rootObserver.observe(source.documentElement, {attributes: true, attributeFilter: ['class', 'style', 'dir', 'lang']});

  const bodyObserver = new MutationObserver(syncBody);
  bodyObserver.observe(source.body, {attributes: true, attributeFilter: ['class']});

  return () => {
    headObserver.disconnect();
    rootObserver.disconnect();
    bodyObserver.disconnect();
    mirrored.clear();
  };
}
