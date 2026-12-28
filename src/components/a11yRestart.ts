import confirmationPopup from '@components/confirmationPopup';
import type {PopupPeerButton} from '@components/popups/peer';
import Modes, {setKeptFlag} from '@config/modes';
import apiManagerProxy from '@lib/apiManagerProxy';

/** Resolves once agreed to, rejects when cancelled. Without the layer a popup neither takes the focus nor gives it back, so this one does both */
export default async function confirmA11yRestart(on: boolean, opener: HTMLElement, hasOtherChanges?: boolean) {
  const button: PopupPeerButton = {langKey: 'Experimental.Restart'};
  try {
    await confirmationPopup({
      className: 'popup-a11y-restart',
      titleLangKey: 'Experimental.Restart.Title',
      descriptionLangKey: hasOtherChanges ?
        'Experimental.Restart.EveryTab' :
        on ? 'Experimental.A11y.RestartOn' : 'Experimental.A11y.RestartOff',
      button,
      // * Enter is left to the button in focus: the popup's own would confirm on Cancel too, and does nothing on a touch screen
      btnConfirmOnEnter: () => undefined,
      onShow: () => {
        if(!Modes.a11y) setTimeout(() => button.element?.focus(), 0);
      }
    });
  } catch(err) {
    if(!Modes.a11y) opener.focus({preventScroll: true});
    throw err;
  }
}

export function restartWithA11y(on: boolean) {
  setKeptFlag('a11y', on);
  apiManagerProxy.reloadEveryTab(on ? [] : ['a11y']);
}
