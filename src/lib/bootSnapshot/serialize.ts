/*
 * The chat list's column as markup for the boot snapshot (see ./index.ts): its first screen, as it is painted, with
 * every picture made a data URL. What may stay of it is the allowlist's to say (./sanitize.ts), which this goes
 * through for every element, attribute and style element, once - what it makes is what the allowlist keeps of it, as
 * the reader finds it again; and nothing the list conceals is kept - not even under what would cover it, which the
 * snapshot does not have.
 */

import {walkAllowlisted, SNAPSHOT_PEER_ATTRIBUTE, styleElementMarkup} from '@lib/bootSnapshot/sanitize';
import {MEDIA_SPOILER_CLASS} from '@components/wrappers/mediaSpoilerClass';
import {mediaCropToDataURL} from '@helpers/canvas/scaleMediaElement';
import cssRulesToText from '@helpers/dom/cssRulesToText';
import spoiler from '@lib/richTextProcessor/spoiler';
import {escapeHtmlAttribute, escapeHtmlText} from '@helpers/string/encodeEntities';
import getCoverCrop from '@helpers/canvas/getCoverCrop';
import {SNAPSHOT_SKIP_CLASS} from '@lib/bootSnapshot/common';

const MAX_PICTURE_SIDE = 512;
const MAX_PIXEL_RATIO = 2;
// * a picture this wide or wider is a photo: lossy, small
const PHOTO_MIN_SIDE = 32;
const PHOTO_QUALITY = .9;

// * a text spoiler: its letters (a chat list's are scrambled already, drawn over by dust the snapshot has not) - kept
// * scrambled whatever they are, in the same number for the same place
const TEXT_SPOILER = '.spoiler, .spoiler-text, .bluff-spoiler, [data-markup="markup-spoiler"]';

export type SerializeOptions = {
  /** what is lower on the screen than this is not kept (a row starting under the column's bottom) */
  bottom: number,
  /** at most this many rows of chats */
  maxRows: number,
  /** a data URL of the picture as it is shown, or nothing */
  picture: (element: HTMLImageElement) => string | undefined,
  /** a row of a chat left out: it shows what the next start would not */
  skipRow?: (row: HTMLElement) => boolean
};

const isMediaCovered = (element: Element) => {
  for(let child = element.firstElementChild; child; child = child.nextElementSibling) {
    if(child.classList.contains(MEDIA_SPOILER_CLASS)) return true;
  }

  return false;
};

export function serializeColumn(column: HTMLElement, options: SerializeOptions) {
  let rows = 0;
  const html = walkAllowlisted<string, {inSpoiler: boolean, covered: boolean}>(column, {
    text: (data, {inSpoiler}) => escapeHtmlText(inSpoiler ? spoiler(data) : data),
    style: styleElementMarkup,
    // * as the page has it now: a rule changed through the CSSOM is not in the element's text (createStyleRule)
    rules: (element) => {
      const rules = element.sheet?.cssRules;
      return rules ? cssRulesToText(rules) : element.textContent || '';
    },
    element: (name, isSvg, attributes, children) => {
      const open = `<${name}${attributes.map(([key, value]) => ` ${key}="${escapeHtmlAttribute(value)}"`).join('')}>`;
      return children ? `${open}${children.join('')}</${name}>` : open;
    },
    enter: (element, name, inSvg, {inSpoiler, covered}) => {
      // * a canvas (custom emoji, a spoiler's dust, an animation) the allowlist leaves out: the app draws it some time
      // * after its first rows, which the snapshot shows as they come without it. Nor what it shows for a moment only
      // * (`SNAPSHOT_SKIP_CLASS`): the next start would not
      if(element.classList.contains('loading-dialog-skeleton') || element.classList.contains(SNAPSHOT_SKIP_CLASS)) return;

      // * the column's hidden parts (another tab of the slider, the search, what is held unseen) are not on the screen
      if((!inSvg || name === 'svg') && element.checkVisibility && !element.checkVisibility({visibilityProperty: true})) {
        return;
      }

      const attributes: Record<string, string> = {};
      if(element.classList.contains('chatlist-chat')) {
        if(rows >= options.maxRows || element.getBoundingClientRect().top >= options.bottom) return;
        if(options.skipRow?.(element as HTMLElement)) return;
        ++rows;
        // * its chat: the real list's row of it is matched at the hand-off
        const peerId = (element as HTMLElement).dataset.peerId;
        if(peerId) attributes[SNAPSHOT_PEER_ATTRIBUTE] = peerId;
      }

      // * a cover over media: a spoiler or sensitive content, as the list draws it (wrapMediaSpoiler) - none of the
      // * pictures of the box it covers is kept, nor its blurred thumbnail
      covered ||= isMediaCovered(element) || element.classList.contains(MEDIA_SPOILER_CLASS);
      inSpoiler ||= element.matches(TEXT_SPOILER);

      // * a picture as a data URL, in place of its own source
      if(name === 'img') {
        const src = !covered && options.picture(element as HTMLImageElement);
        if(!src) return;
        attributes.src = src;
      }

      return {state: {inSpoiler, covered}, attributes};
    }
  }, {inSpoiler: false, covered: false});

  return {html: html ?? '', rows};
}

/**
 * A picture as it is shown, at the screen's pixel ratio (up to 2), cut to its box's shape (as `cover` does), of the
 * box's `width` and `height` as measured. Nothing for one not loaded yet, or one the page may not read
 */
export function pictureToDataURL(element: HTMLImageElement, width: number, height: number) {
  try {
    if(!element.complete || !element.naturalWidth || !width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    const canvasWidth = Math.min(MAX_PICTURE_SIDE, Math.round(width * ratio));
    const canvasHeight = Math.min(MAX_PICTURE_SIDE, Math.round(height * ratio));
    const isPhoto = Math.min(width, height) >= PHOTO_MIN_SIDE;
    return mediaCropToDataURL({
      media: element,
      crop: getCoverCrop(element.naturalWidth, element.naturalHeight, canvasWidth, canvasHeight),
      width: canvasWidth,
      height: canvasHeight,
      mimeType: isPhoto ? 'image/webp' : 'image/png',
      quality: isPhoto ? PHOTO_QUALITY : undefined,
      // * as the page scales it down
      smoothingQuality: 'high'
    });
  } catch(err) {}
}
