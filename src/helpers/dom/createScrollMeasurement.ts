import {IS_OVERLAY_SCROLL_SUPPORTED} from '@environment/overlayScrollSupport';
import {nodeWindowFrame, nodeWindowTimeout} from '@helpers/appWindow';

const SCROLL_THROTTLE = /* IS_ANDROID ? 200 :  */24;

/** The scroll measurements of `getNode()`, one at a time: `schedule(callback)` runs it at the next measurement unless one is to come: next frame, or where the scrollbar overlays the content, after SCROLL_THROTTLE ms of the timers of the window the node is in (a Document PiP window runs frames and timers while the tab is hidden). `cancel()` calls it off and says whether there was one. */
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
