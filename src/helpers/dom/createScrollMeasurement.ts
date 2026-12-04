import {IS_OVERLAY_SCROLL_SUPPORTED} from '@environment/overlayScrollSupport';
import {nodeWindowFrame, nodeWindowTimeout} from '@helpers/appWindow';

const SCROLL_THROTTLE = /* IS_ANDROID ? 200 :  */24;

/**
 * The measurements of the scroll of `getNode()`, one at a time: `schedule(callback)` has `callback` run when the scroll is
 * next measured, unless one is to come already — in the next frame of the window the node is in, which moves the
 * scrollbar's thumb along, or, where the scrollbar overlays the content and there is no thumb of ours, once
 * SCROLL_THROTTLE ms of that window's timers have run. That window is a Document PiP window while the app is there, which
 * draws and runs its timers while the tab under it is hidden; the node moving to another window meanwhile, it is asked of
 * that one. `cancel()` calls the one to come off, and says whether there was one
 */
export default function createScrollMeasurement(getNode: () => Node) {
  let cancelMeasurement: () => void;
  return {
    schedule(callback: () => void) {
      const measure = () => {
        cancelMeasurement = undefined;
        callback();
      };
      cancelMeasurement ||= IS_OVERLAY_SCROLL_SUPPORTED() ?
        nodeWindowTimeout(getNode, measure, SCROLL_THROTTLE) :
        nodeWindowFrame(getNode, measure);
    },
    cancel() {
      const pending = cancelMeasurement;
      cancelMeasurement = undefined;
      pending?.();
      return !!pending;
    }
  };
}
