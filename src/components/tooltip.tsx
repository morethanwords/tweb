import clamp from '@helpers/number/clamp';
import OverlayClickHandler from '@helpers/overlayClickHandler';
import {getOverlayRoot} from '@helpers/appWindow';
import classNames from '@helpers/string/classNames';
import {createMemo, createRoot, createSignal, onMount, JSX} from 'solid-js';
import {Portal} from 'solid-js/web';
import {IconTsx} from '@components/iconTsx';
import SetTransition from '@components/singleTransition';
import tooltipController from '@helpers/tooltipController';
import {snap} from '@components/chat/bubbleShape';

const KEEP_TOOLTIP = true;
const tooltipOverlayClickHandler = new OverlayClickHandler(undefined, true);
export default function showTooltip({
  element,
  class: className,
  container = element.parentElement,
  vertical,
  textElement,
  subtitleElement,
  paddingX = 0,
  offsetY = 0,
  centerVertically,
  onClose,
  icon,
  auto,
  // Mount into the active window's body: the tooltip must render in the Document PiP window when popped out.
  mountOn = getOverlayRoot(),
  relative,
  absolute,
  lighter,
  rightElement,
  useOverlay = mountOn === getOverlayRoot()
}: {
  element: HTMLElement,
  class?: string,
  container?: HTMLElement,
  vertical: 'top' | 'bottom',
  textElement?: HTMLElement | DocumentFragment,
  subtitleElement?: HTMLElement | DocumentFragment,
  rightElement?: JSX.Element,
  paddingX?: number,
  offsetY?: number,
  centerVertically?: boolean,
  onClose?: () => void,
  icon?: Icon,
  auto?: boolean,
  mountOn?: HTMLElement,
  relative?: boolean,
  // Absolute within `mountOn` (the offset parent) instead of viewport-fixed, so the tooltip scrolls with its anchor.
  absolute?: boolean,
  lighter?: boolean,
  useOverlay?: boolean
}) {
  const containerRect = !relative && container.getBoundingClientRect();
  const elementRect = !relative &&  element.getBoundingClientRect();
  const mountRect = absolute && mountOn.getBoundingClientRect();

  let close: () => void;
  createRoot((dispose) => {
    let unregisterTooltip = () => false;
    const [getRect, setRect] = createSignal<DOMRect>();

    const verticalOffset = 12;
    const getTopAbove = (rect: DOMRect) => (centerVertically ? elementRect.top + elementRect.height / 2 : elementRect.top) - rect.height - verticalOffset + offsetY;
    const placement = createMemo(() => {
      const rect = getRect();
      return vertical === 'top' && rect && !relative && getTopAbove(rect) < 0 ? 'bottom' : vertical;
    });

    const getStyle = (): JSX.CSSProperties => {
      const css: JSX.CSSProperties = {
        'max-width': Math.min(containerRect.width - paddingX * 2, 320) + 'px'
      };

      if(absolute) css.position = 'absolute';

      const rect = getRect();
      if(!rect) {
        return css;
      }

      const mountLeft = absolute ? mountRect.left : 0;
      const mountTop = absolute ? mountRect.top : 0;

      const minX = Math.min(containerRect.left + paddingX, containerRect.right);
      const maxX = Math.max(containerRect.left, containerRect.right - Math.min(containerRect.width, rect.width) - paddingX);

      // * On the device's pixels (`snap`): the notch meets the plate on a row of pixels of its own. Where both shared one,
      // * each covering part of it, the two see-through plates would leave a lighter line there between them
      const centerX = elementRect.left + (elementRect.width - rect.width) / 2;
      const left = snap(clamp(centerX, minX, maxX));
      if(placement() === 'top') css.top = snap(getTopAbove(rect)) - mountTop + 'px';
      else css.top = snap(elementRect.bottom + verticalOffset) - mountTop + 'px';
      css.left = left - mountLeft + 'px';

      const notchCenterX = elementRect.left + (elementRect.width - 19) / 2;
      css['--notch-offset'] = notchCenterX - left + 'px';

      return css;
    };

    let div: HTMLDivElement;
    const tooltip = (
      <div
        ref={div}
        class={classNames('tooltip', 'tooltip-' + placement(), icon && 'tooltip-with-icon', className, lighter && 'tooltip-lighter')}
        style={!relative && getStyle()}
      >
        <div class="tooltip-part tooltip-background"></div>
        <span class="tooltip-part tooltip-notch"></span>
        <div class="tooltip-part tooltip-text">
          {icon && <IconTsx icon={icon} class="tooltip-icon" />}
          {subtitleElement ? (
            <>
              <div>{textElement}</div>
              <div class="tooltip-subtitle">{subtitleElement}</div>
            </>
          ) : textElement}
        </div>
        {rightElement && <div class="tooltip-part tooltip-right">{rightElement}</div>}
      </div>
    );

    <Portal mount={mountOn}>
      {tooltip}
    </Portal>

    onMount(() => {
      !relative && setRect(div.getBoundingClientRect());
      div.classList.add('mounted');
      SetTransition({
        element: div,
        className: 'is-visible',
        duration: 200,
        useRafs: 2,
        forwards: true
      });
    });

    let closed = false;
    const onToggle = (open: boolean) => {
      if(open) {
        return;
      }

      closed = true;
      clearTimeout(timeout);
      SetTransition({
        element: div,
        className: 'is-visible',
        duration: 200,
        forwards: false,
        onTransitionEnd: () => {
          unregisterTooltip();
          onClose?.();
          dispose();
        }
      });
    };

    close = () => {
      if(closed) {
        return;
      }

      if(useOverlay) {
        tooltipOverlayClickHandler.close();
        if(!closed) onToggle(false);
      } else {
        onToggle(false);
      }
    };

    const timeout = KEEP_TOOLTIP && !auto ? 0 : window.setTimeout(close, 3000);
    unregisterTooltip = tooltipController.register(close);

    useOverlay && Promise.resolve().then(() => {
      if(closed) return;
      tooltipOverlayClickHandler.open(mountOn);
      tooltipOverlayClickHandler.addEventListener('toggle', onToggle, {once: true});
    });
  });

  return {close};
}
