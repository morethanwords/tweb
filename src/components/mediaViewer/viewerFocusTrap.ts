import createFocusTrap, {FocusTrap, isFocusWithinOrLost} from '@helpers/dom/focusTrap';
import {getFullScreenElement} from '@helpers/dom/fullScreen';

/**
 * Keeps the focus it took from its opener (with the a11y layer, as `createFocusTrap`): Tab goes round its controls.
 * It gives the focus back to the opener itself once gone, so letting go restores nothing.
 */
export default function createViewerFocusTrap(element: HTMLElement) {
  let trap: FocusTrap, opener: HTMLElement;
  // its video in full screen keeps the keyboard, as the browser has it: the trap would send Tab on to controls that take no focus then
  const isActive = () => {
    const fullScreen = getFullScreenElement();
    return !fullScreen || fullScreen === element || !element.contains(fullScreen);
  };

  return {
    hold(restoreTo: HTMLElement) {
      opener = restoreTo;
      (trap ??= createFocusTrap(element, isActive)).activate(restoreTo, element);
    },

    /** While its video plays in its own window the viewer is hidden; back, it takes the focus again only if nothing else (a popup over the page) took it meanwhile */
    stepAside(aside: boolean) {
      if(!opener) return;
      if(aside) {
        trap.deactivate(false);
        return;
      }

      if(isFocusWithinOrLost(element)) {
        trap.activate(opener, element);
      }
    },

    release() {
      opener = undefined;
      trap?.deactivate(false);
    }
  };
}
