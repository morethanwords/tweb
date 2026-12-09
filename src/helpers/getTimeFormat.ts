// https://stackoverflow.com/a/61676104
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
  const timeFormat = offsetWidth > 110 ? 'h12' : 'h23';
  // console.log('timeFormat', timeFormat, offsetWidth);
  return timeFormat;
}
