import {IS_APPLE} from '@environment/userAgent';

export default function isModKeyPressed(e: KeyboardEvent | MouseEvent) {
  return IS_APPLE ? e.metaKey : e.ctrlKey;
}
