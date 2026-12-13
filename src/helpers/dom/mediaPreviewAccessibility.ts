import type {Document, Photo} from '@layer';
import ensureButtonSemantics from '@helpers/dom/ensureButtonSemantics';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import I18n, {LangPackKey} from '@lib/langPack';

export const MEDIA_PREVIEW_SELECTOR = '.attachment, .grouped-item, .media-photo';
// * a preview that holds one of these (a spoiler's reveal button) is no button itself: that one is the control
const CONTROL_SELECTOR = 'button, a[href], input, [role="button"]';
const gridTileLabels: WeakMap<HTMLElement, LangPackKey> = new WeakMap();

export default function makeMediaPreviewsAccessible(container: HTMLElement) {
  if(gridTileLabels.has(container)) {
    makeGridMediaAccessible(container);
    return;
  }

  const previews = Array.from(container.querySelectorAll<HTMLElement>(MEDIA_PREVIEW_SELECTOR));
  if(container.matches(MEDIA_PREVIEW_SELECTOR)) previews.unshift(container);
  previews.forEach((element) => {
    if(element.hasAttribute('role') || element.querySelector(`${MEDIA_PREVIEW_SELECTOR}, ${CONTROL_SELECTOR}`)) return;
    ensureButtonSemantics(element);
    element.setAttribute('aria-label', I18n.format('AccDescr.OpenMedia', true));
  });
}

/**
 * The preview a spoiler covers, to be the media's button once the spoiler goes: a media grid's tile — one named as such
 * (`makeGridMediaAccessible`), whatever its class — or a message's
 */
export function getSpoilerMediaPreview(mediaSpoiler: HTMLElement) {
  for(let element = mediaSpoiler.parentElement; element; element = element.parentElement) {
    if(gridTileLabels.has(element)) {
      return element;
    }
  }

  return mediaSpoiler.closest<HTMLElement>(MEDIA_PREVIEW_SELECTOR);
}

export function makeGridMediaAccessible(tile: HTMLElement, media?: Photo.photo | Document.document) {
  if(media) {
    gridTileLabels.set(tile, media._ === 'photo' ? 'AttachPhoto' : media.type === 'gif' ? 'AttachGif' : 'AttachVideo');
  }

  if(tile.hasAttribute('role') || tile.querySelector(CONTROL_SELECTOR)) {
    return;
  }

  ensureButtonSemantics(tile);
  tile.setAttribute('aria-label', I18n.format(gridTileLabels.get(tile), true));
  tile.addEventListener('keydown', buttonKeyDown);
}
