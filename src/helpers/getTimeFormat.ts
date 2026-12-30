import {IS_CHROMIUM, IS_FIREFOX} from '@environment/userAgent';

export default function getTimeFormat(): 'h12' | 'h23' {
  // * evaluated in a worker too (the state's defaults), where there is no page to measure: 24 hours, as a page measures it
  // * for a locale without am/pm - the page's own measurement is what its settings take
  if(typeof document === 'undefined') return 'h23';

  const t = document.createElement('input');
  t.type = 'time';
  t.value = '15:00';
  t.style.visibility = 'hidden';
  document.body.append(t);
  const offsetWidth = t.offsetWidth;
  t.remove();
  // With and without AM/PM the field measures 94–96/63 px in Firefox, 108–110/81 in Chromium on Linux and 113–116/101 in WebKit.
  const threshold = IS_FIREFOX ? 75 : IS_CHROMIUM ? 100 : 110;
  return offsetWidth > threshold ? 'h12' : 'h23';
}
