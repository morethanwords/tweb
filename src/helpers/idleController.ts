import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import EventListenerBase from '@helpers/eventListenerBase';
import {IS_PREVIEW} from '@config/debug';
import {getAppWindow, onAppWindowChange} from '@helpers/appWindow';

const FOCUS_EVENT_NAME = IS_TOUCH_SUPPORTED ? 'touchstart' : 'mousemove';
const DO_NOT_IDLE = IS_PREVIEW; // the preview window is never focused — don't let it look idle

export class IdleController extends EventListenerBase<{
  change: (idle: boolean) => void
}> {
  private _isIdle: boolean;

  private focusPromise: Promise<void>;
  private focusResolve?: () => void;

  private holds = 0;
  private heldPromise: Promise<void>;
  private heldResolve: () => void;

  private boundWindow: Window;
  private onBlur = () => {
    this.isIdle = true;
    if(this._isIdle) {
      this.waitForFocus();
    }
  };
  private onActive = () => {
    this.isIdle = false;
  };

  constructor() {
    super();

    this._isIdle = !DO_NOT_IDLE;
    this.focusPromise = Promise.resolve();
    // A window already focused at startup will receive no focus event to release the wait.
    if(this._isIdle && !getAppWindow().document.hasFocus()) {
      this.waitForFocus();
    }

    // Track blur/focus/activity on whichever window the app currently lives in — the tab, or the
    // Document PiP window while popped out. Bound to the MAIN window only, the app would look idle the
    // instant the user focuses the PiP (the tab blurs) and pause every animation (media spoilers go
    // blank); and PiP mouse activity would never reach it to wake it back up.
    this.bindWindow(getAppWindow(), false);
    onAppWindowChange((win) => this.bindWindow(win, true));

    this.addEventListener('change', (idle) => {
      if(idle) {
        this.waitForFocus();
      } else {
        const resolve = this.focusResolve;
        this.focusResolve = undefined;
        resolve?.();
      }
    });
  }

  private waitForFocus() {
    if(this.focusResolve) {
      return;
    }

    this.focusPromise = new Promise((resolve) => {
      this.focusResolve = resolve;
    });
  }

  private bindWindow(win: Window, isSwitch: boolean) {
    const prev = this.boundWindow;
    if(prev) {
      prev.removeEventListener('blur', this.onBlur);
      prev.removeEventListener('focus', this.onActive);
      prev.removeEventListener(FOCUS_EVENT_NAME, this.onActive);
      prev.removeEventListener('keydown', this.onActive, {capture: true});
    }

    this.boundWindow = win;
    win.addEventListener('blur', this.onBlur);
    win.addEventListener('focus', this.onActive);
    win.addEventListener(FOCUS_EVENT_NAME, this.onActive, {once: true, passive: true});
    // * a key pressed is activity too: a page that started in the window in use hears of no focus, and used with
    // * the keyboard alone (a passcode typed) it would count as idle all along
    win.addEventListener('keydown', this.onActive, {once: true, passive: true, capture: true});

    // Moving the app INTO a window (PiP pop-in/out) is itself active use of that window — wake up so
    // animations keep playing even though the window we left has just blurred.
    if(isSwitch) {
      this.isIdle = false;
    }
  }

  /**
   * Settles once the user can see the app: the window has the focus, and nothing holds it (holdFocus) -
   * a hold that came while it waited for the focus included.
   */
  public getFocusPromise(): Promise<void> {
    if(this.holds) {
      return this.heldPromise.then(() => this.getFocusPromise());
    }

    return this.focusPromise.then(() => this.holds ? this.getFocusPromise() : undefined);
  }

  /** Whoever waits for the focus is let go, having ended by then: the client is locked, and the focus may be long in coming */
  public dropFocusWaits() {
    const resolve = this.focusResolve;
    if(!resolve) return;
    this.focusResolve = undefined;
    resolve();
    this.waitForFocus();
  }

  /**
   * The app is out of the user's sight while the window keeps the focus - an account's sign-in stands over
   * it: what waits for their eyes (a chat's read mark) waits until the returned release. Nothing else of
   * being idle comes with it.
   */
  public holdFocus() {
    if(!this.holds++) {
      this.heldPromise = new Promise((resolve) => this.heldResolve = resolve);
    }

    let released = false;
    return () => {
      if(released) return;
      released = true;
      if(!--this.holds) {
        this.heldResolve();
      }
    };
  }

  public get isIdle() {
    return this._isIdle;
  }

  public set isIdle(value: boolean) {
    if(this._isIdle === value) {
      return;
    }

    if(DO_NOT_IDLE && value) {
      return;
    }

    this._isIdle = value;
    this.dispatchEvent('change', value);
  }
}

const idleController = new IdleController();
export default idleController;
