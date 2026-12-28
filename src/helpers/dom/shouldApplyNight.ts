import findUpClassName from '@helpers/dom/findUpClassName';
import overlayCounter from '@helpers/overlayCounter';

/** Whether an overlay opened from `trigger` is dark in any theme: it stands outside the dark part of the page its trigger is in */
export default function shouldApplyNight(trigger?: HTMLElement) {
  if(overlayCounter.isDarkOverlayActive) return true;
  const nightAncestor = trigger && findUpClassName(trigger, 'night');
  return !!nightAncestor && nightAncestor !== document.documentElement;
}
