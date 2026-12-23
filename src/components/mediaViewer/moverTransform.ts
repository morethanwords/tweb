/**
 * The mover moves through a registered property (`@property` in mediaViewer.scss) where supported: a `transform`
 * transition runs on the compositor ahead of the main-thread clip-path, corner and size transitions, so the picture
 * flew back over the topbar before its clip caught up.
 */
const PROPERTY = '--media-viewer-mover-transform';

export const MOVER_TRANSFORM_PROPERTY = typeof CSS !== 'undefined' && 'registerProperty' in CSS ? PROPERTY : 'transform';

export const MOVER_TRANSFORM_SYNCED_CLASS = 'is-transform-synced';

export function setMoverTransform(mover: HTMLElement, transform: string) {
  mover.style.setProperty(MOVER_TRANSFORM_PROPERTY, transform);
}

export function getMoverTransform(mover: HTMLElement) {
  return mover.style.getPropertyValue(MOVER_TRANSFORM_PROPERTY);
}
