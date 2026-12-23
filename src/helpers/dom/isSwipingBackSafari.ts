import {IS_MOBILE_SAFARI} from '@environment/userAgent';

export default function isSwipingBackSafari(e: TouchEvent | MouseEvent) {
  return IS_MOBILE_SAFARI && 'touches' in e && e.touches[0].clientX < 30;
}
