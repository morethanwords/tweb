import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {IS_MOBILE_SAFARI} from '@environment/userAgent';
import cancelEvent from '@helpers/dom/cancelEvent';
import {CLICK_EVENT_NAME, hasMouseMovedSinceDown} from '@helpers/dom/clickEvent';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import EventListenerBase from '@helpers/eventListenerBase';
import {getOverlayRoot} from '@helpers/appWindow';
import Modes from '@config/modes';

export default class OverlayClickHandler extends EventListenerBase<{
  toggle: (open: boolean) => void
}> {
  protected element: HTMLElement;
  protected overlay: HTMLElement;
  protected listenerOptions: AddEventListenerOptions;
  protected onEscape?: NavigationItem['onEscape'];
  protected realmDocument: Document = document;
  protected realmWindow: Window & typeof globalThis = window;
  public letThrough: HTMLElement;

  constructor(
    protected navigationType?: NavigationItem['type'],
    protected withOverlay?: boolean,
    // a press from the keyboard (or assistive technology) is aimed at the focused control: close,
    // but let it through — for an overlay that only informs, like a toast
    protected passKeyboardActivation?: boolean
  ) {
    super(false);
    this.listenerOptions = withOverlay ? {} : {capture: true};
  }

  protected onClick = (e: MouseEvent | TouchEvent) => {
    if(hasMouseMovedSinceDown(e)) {
      return;
    }

    if(this.element) {
      const isRoot = this.element === this.element.ownerDocument.body;
      if(!isRoot && findUpAsChild(e.target as HTMLElement, this.element)) {
        return;
      }
    }

    const keyboardActivation = Modes.a11y && e.type === 'click' && (e as MouseEvent).detail === 0;
    const letThrough = this.letThrough?.contains(e.target as Node);
    if(this.listenerOptions?.capture && !(this.passKeyboardActivation && keyboardActivation) && !letThrough) {
      cancelEvent(e);
    }

    this.close(e);
  };

  public close(e?: MouseEvent | TouchEvent) {
    this.letThrough = undefined;
    if(this.element) {
      this.overlay?.remove();
      this.element = undefined;
      this.dispatchEvent('toggle', false);
    }

    if(!IS_TOUCH_SUPPORTED) {
      this.realmWindow.removeEventListener('contextmenu', this.onClick, this.listenerOptions);
    }

    this.realmDocument.removeEventListener(CLICK_EVENT_NAME, this.onClick, this.listenerOptions);

    if(!IS_MOBILE_SAFARI && this.navigationType) {
      appNavigationController.removeByType(this.navigationType);
    }
  }

  public open(element = getOverlayRoot()) {
    this.close();

    const doc = this.realmDocument = element.ownerDocument || document;
    const win = this.realmWindow = (doc.defaultView as Window & typeof globalThis) || window;

    if(!IS_MOBILE_SAFARI && this.navigationType) {
      appNavigationController.pushItem({
        type: this.navigationType,
        onEscape: this.onEscape,
        noBlurOnPop: Modes.a11y,
        onPop: (canAnimate) => {
          this.close();
        }
      });
    }

    this.element = element;

    if((!this.overlay || this.overlay.ownerDocument !== doc) && this.withOverlay) {
      this.overlay = doc.createElement('div');
      this.overlay.classList.add('btn-menu-overlay');

      // ! because this event must be canceled, and can't cancel on menu click (below)
      this.overlay.addEventListener(CLICK_EVENT_NAME, (e) => {
        cancelEvent(e);
        this.onClick(e);
      });
    }

    const isRoot = this.element === doc.body;
    if(this.overlay) {
      if(isRoot) {
        this.element.append(this.overlay);
      } else {
        this.element.parentElement.insertBefore(this.overlay, this.element);
      }
    }

    if(!IS_TOUCH_SUPPORTED) {
      win.addEventListener('contextmenu', this.onClick, {...this.listenerOptions, once: true});
    }

    // ! safari iOS doesn't handle window click event on overlay, idk why
    doc.addEventListener(CLICK_EVENT_NAME, this.onClick, this.listenerOptions);

    this.dispatchEvent('toggle', true);
  }
}
