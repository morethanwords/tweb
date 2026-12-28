import type {DialogDom} from '@components/dialogElement';
import replaceContent from '@helpers/dom/replaceContent';
import {formatDateAccordingToTodayNew} from '@helpers/date';

/** The label is relative to the current day: with the date kept, a list writes it anew on another one */
export default function setDialogTime(dom: DialogDom, date: number | undefined) {
  dom.lastTimeDate = date;
  if(date !== undefined) {
    replaceContent(dom.lastTimeSpan, formatDateAccordingToTodayNew(new Date(date * 1000)));
  } else {
    dom.lastTimeSpan.replaceChildren();
  }
}
