/* Nothing the list conceals (a spoiler, a cover over media) is kept, not even under what covers it */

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

// * a text spoiler's letters are kept scrambled whatever they are, in the same number for the same place
const TEXT_SPOILER = '.spoiler, .spoiler-text, .bluff-spoiler, [data-markup="markup-spoiler"]';

export type SerializeOptions = {
  bottom: number,
  maxRows: number,
  picture: (element: HTMLImageElement) => string | undefined,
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
      // * a canvas the allowlist leaves out is drawn by the app some time after the first rows; what shows for a moment only (`SNAPSHOT_SKIP_CLASS`) is not kept either
      if(element.classList.contains('loading-dialog-skeleton') || element.classList.contains(SNAPSHOT_SKIP_CLASS)) return;

      if((!inSvg || name === 'svg') && element.checkVisibility && !element.checkVisibility({visibilityProperty: true})) {
        return;
      }

      const attributes: Record<string, string> = {};
      if(element.classList.contains('chatlist-chat')) {
        if(rows >= options.maxRows || element.getBoundingClientRect().top >= options.bottom) return;
        if(options.skipRow?.(element as HTMLElement)) return;
        ++rows;
        const peerId = (element as HTMLElement).dataset.peerId;
        if(peerId) attributes[SNAPSHOT_PEER_ATTRIBUTE] = peerId;
      }

      // * a cover over media (wrapMediaSpoiler): none of the pictures of the box it covers is kept, nor its blurred thumbnail
      covered ||= isMediaCovered(element) || element.classList.contains(MEDIA_SPOILER_CLASS);
      inSpoiler ||= element.matches(TEXT_SPOILER);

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

/** Nothing for a picture not loaded yet or one the page may not read */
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
      smoothingQuality: 'high'
    });
  } catch(err) {}
}
