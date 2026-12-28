import SwipeHandler, {getEvent} from '@components/swipeHandler';
import {toastNew} from '@components/toast';
import {getOverlayRoot} from '@helpers/appWindow';
import rootScope from '@lib/rootScope';
import I18n from '@lib/langPack';
import {appSettings, setAppSettings} from '@stores/appSettings';
import {
  MIN_SIDEBAR_WIDTH,
  SIDEBAR_COLLAPSE_FACTOR,
  setUserPreferredLeft,
  setUserPreferredRight
} from '@helpers/updateColumnWidths';

export type ColumnResizeSide = 'left' | 'right';

export type InstallColumnResizeOptions = {
  columnEl: HTMLElement;
  side: ColumnResizeSide;
  isCollapsed?: () => boolean;
  setCollapsed?: (collapsed: boolean) => void;
  onCollapsedChange?: () => void;
  preventCollapse?: () => boolean;
  onSwipeTick?: () => void;
};

export default function installColumnResize(opts: InstallColumnResizeOptions): void {
  const {columnEl, side, isCollapsed, setCollapsed, onCollapsedChange, preventCollapse, onSwipeTick} = opts;
  const otherBodyClass = side === 'left' ? 'resizing-left-sidebar' : 'resizing-right-sidebar';

  const handle = document.createElement('div');
  handle.classList.add('sidebar-resize-handle', `sidebar-resize-handle-${side}`);
  columnEl.append(handle);

  const swipeHandler = new SwipeHandler({
    element: handle,
    setCursorTo: getOverlayRoot(),
    onStart: () => {
      handle.classList.add('is-active');
      document.body.classList.add(otherBodyClass);
      if(!appSettings.seenTooltips.sidebarResize) {
        setAppSettings('seenTooltips', 'sidebarResize', true);
        toastNew({langPackKey: 'Sidebar.Resize.ShiftTip'});
      }
    },
    onSwipe: (_, __, _e) => {
      const e = getEvent(_e);
      const rect = columnEl.getBoundingClientRect();
      // The handle sits on the inner edge of its column; width is the
      // distance from the OUTER edge to the pointer. The left column is the
      // inline-start one, so in a right-to-left layout it is on the right.
      const isOnLeft = (side === 'left') !== I18n.getIsRTL();
      const rawWidth = isOnLeft ?
        Math.round(e.clientX - rect.left) :
        Math.round(rect.right - e.clientX);

      const isShift = (e as MouseEvent).shiftKey === true;

      if(side === 'left') {
        const wasCollapsed = !!isCollapsed?.();
        const collapsed = !preventCollapse?.() && rawWidth < MIN_SIDEBAR_WIDTH * SIDEBAR_COLLAPSE_FACTOR;
        setUserPreferredLeft(collapsed ? 0 : rawWidth);
        setCollapsed?.(collapsed);
        if(collapsed !== wasCollapsed) onCollapsedChange?.();
        if(isShift) {
          setUserPreferredRight(collapsed ? MIN_SIDEBAR_WIDTH : rawWidth);
        }
      } else {
        setUserPreferredRight(rawWidth);
        if(isShift) setUserPreferredLeft(rawWidth);
      }

      rootScope.dispatchEvent('resizing_left_sidebar');
      onSwipeTick?.();
    },
    onReset: () => {
      handle.classList.remove('is-active');
      document.body.classList.remove(otherBodyClass);
    }
  });

  // another tab can lock the app in the middle of a drag
  rootScope.addEventListener('app_locked', () => swipeHandler.reset());
}
