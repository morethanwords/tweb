import {EDGE_STRIP_PX, type GestureClaim} from 'widget-sandbox/shared/gesture-policy';
import I18n from '@lib/langPack';

export const WIDGET_ATTRIBUTE = 'data-widget-block';
const claims = new WeakMap<Element, GestureClaim>();

export function setWidgetClaim(element: HTMLElement, claim: GestureClaim) {
  claims.set(element, claim);
}

export function isWidgetTarget(target: EventTarget) {
  return !!(target as Element)?.closest?.(`[${WIDGET_ATTRIBUTE}]`);
}

export function getWidgetClaim(target: EventTarget) {
  const element = (target as Element)?.closest?.(`[${WIDGET_ATTRIBUTE}]`);
  return element && claims.get(element);
}

export function isWidgetHorizontalDragTarget(target: EventTarget, clientX: number) {
  const element = (target as Element)?.closest?.(`[${WIDGET_ATTRIBUTE}]`);
  if(!element) return false;
  if(claims.get(element)?.x) return true;
  const rect = element.getBoundingClientRect();
  return (I18n.getIsRTL() ? rect.right - clientX : clientX - rect.left) < EDGE_STRIP_PX;
}
