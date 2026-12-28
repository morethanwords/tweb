import {bindActiveWindowListener, getAppWindow} from '@helpers/appWindow';

/** Calls back once the local date is another one: at midnight, or when the tab is come back to after a sleep through it */
export default function onDayChange(callback: () => void) {
  let day = new Date().toDateString();
  let timeout: number;

  const schedule = () => {
    window.clearTimeout(timeout);
    const now = new Date();
    const nextMidnight = new Date(now);
    nextMidnight.setHours(24, 0, 0, 0);
    timeout = window.setTimeout(check, nextMidnight.getTime() - now.getTime());
  };

  const check = () => {
    schedule();
    const newDay = new Date().toDateString();
    if(newDay === day) return;
    day = newDay;
    callback();
  };

  const onVisible = () => {
    if(getAppWindow().document.visibilityState === 'visible') check();
  };

  schedule();
  const unbind = [
    bindActiveWindowListener((win) => win.document, 'visibilitychange', onVisible),
    bindActiveWindowListener((win) => win, 'focus', onVisible)
  ];

  return () => {
    window.clearTimeout(timeout);
    unbind.forEach((callback) => callback());
  };
}
