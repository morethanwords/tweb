import type {WidgetAction} from 'widget-sandbox/host/widget-host';
import confirmOpenUrl from '@components/popups/confirmOpenUrl';
import setBlankToAnchor from '@lib/richTextProcessor/setBlankToAnchor';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import lastItem from '@helpers/array/lastItem';
import playHapticFeedback from '@helpers/playHapticFeedback';

export type WidgetActionHandler = (action: WidgetAction) => void;

const interceptors: WidgetActionHandler[] = [];
let dialogOpen = false;

export function interceptWidgetActions(handler: WidgetActionHandler) {
  // Wrap each registration so undo removes its own entry even if the same handler was registered twice.
  const interceptor: WidgetActionHandler = (action) => handler(action);
  interceptors.push(interceptor);
  return () => {
    indexOfAndSplice(interceptors, interceptor);
  };
}

function openLink(url: string) {
  const anchor = setBlankToAnchor(document.createElement('a'));
  anchor.href = url;
  dialogOpen = true;
  confirmOpenUrl(anchor, () => dialogOpen = false);
}

function openTelegramLink(url: string) {
  hotReloadGuard.appImManager.openUrl(url, true);
}

export function handleWidgetAction(action: WidgetAction) {
  const interceptor = lastItem(interceptors);
  if(interceptor) return interceptor(action);
  switch(action.kind) {
    case 'openLink':
      if(!dialogOpen) openLink(action.url);
      break;
    case 'openTelegramLink':
      openTelegramLink(action.url);
      break;
    // * the host's haptic gate already let it through: a touch on the widget, or a short series (v0.2.2)
    case 'haptic':
      playHapticFeedback(action.haptic, action.value);
      break;
  }
}
