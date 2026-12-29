import createStatusRegion from '@helpers/dom/createStatusRegion';
import DEBUG from '@config/debug';
import {LangPackKey, i18n} from '@lib/langPack';
import {logger} from '@lib/logger';
import rootScope from '@lib/rootScope';
import getMainConnectionStatus from '@helpers/getMainConnectionStatus';
import {ConnectionStatus} from '@lib/mtproto/connectionStatus';
import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {TabManagers} from '@lib/managers';
import singleInstance from '@lib/singleInstance';
import crossfadeContent from '@helpers/dom/crossfadeContent';
import sequentialDom from '@helpers/sequentialDom';
import {observeResize} from '@components/resizeObserver';
import {CONNECTION_STATUS_TITLE_CLASS} from '@lib/bootSnapshot/pageMarks';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

const NO_STATUS = false;
const TEST_DBLCLICK = false;
const HAVE_RECONNECT_BUTTON = false;
// * a status too long for the title gets smaller down to this share of the title's size, and is cut after that
const MIN_STATUS_SCALE = .7;

/** What the chat list's title says while there is no status to tell */
export const APP_TITLE_KEY: LangPackKey = 'AppName';

export default class ConnectionStatusComponent {
  public static CHANGE_STATE_DELAY = 400;
  public static INITIAL_DELAY = 2000;
  public static ANIMATION_DURATION = 250;

  private hadConnect = false;
  private retryAt: number | undefined;
  private connecting = false;
  private timedOut = false;
  private updating = false;

  private log: ReturnType<typeof logger>;

  private setFirstConnectionTimeout: number;
  private setStateTimeout: number;

  private managers: TabManagers;
  private title: HTMLElement;
  private titleKey: LangPackKey = APP_TITLE_KEY;
  private status: HTMLElement | undefined;
  private unobserveTitle: (() => void) | undefined;
  private announcement: HTMLElement;
  private announcedKey: LangPackKey | undefined;
  private rAF: number;

  /** `title` holds the app's name, which a status takes the place of while there is one */
  public construct(
    managers: TabManagers,
    chatsContainer: HTMLElement,
    title: HTMLElement
  ) {
    this.managers = managers;
    this.title = title;
    this.announcement = createStatusRegion();
    chatsContainer.append(this.announcement);
    this.log = logger('CS', undefined, undefined);

    // * another language's words for the status, in a title as wide as before
    rootScope.addEventListener('language_apply', this.fitStatus);

    rootScope.addEventListener('connection_status_change', (status) => {
      this.setConnectionStatus();
    });

    rootScope.addEventListener('state_synchronizing', () => {
      this.updating = true;
      DEBUG && this.log('updating', this.updating);
      this.setState();
    });

    rootScope.addEventListener('state_synchronized', () => {
      DEBUG && this.log('state_synchronized');
      this.updating = false;
      DEBUG && this.log('updating', this.updating);
      this.setState();
    });

    rootScope.addEventListener('account_switched', () => {
      this.updating = false;
      this.setConnectionStatus();
    });

    this.setFirstConnectionTimeout = window.setTimeout(
      this.setConnectionStatus,
      ConnectionStatusComponent.INITIAL_DELAY
    );

    if(TEST_DBLCLICK) {
      let bool = true;
      document.addEventListener('dblclick', () => {
        this.setConnectionStatus(bool ? (
            bool = false,
            ConnectionStatus.Closed
          ) : (
            bool = true,
            this.updating = false,
            ConnectionStatus.Connected
          )
        );
      });
    }
  }

  private setConnectionStatus = (overrideStatus?: ConnectionStatus) => {
    const managers = bindManagersToSession(this.managers);
    getMainConnectionStatus().then((status) => {
      if(this.setFirstConnectionTimeout) {
        clearTimeout(this.setFirstConnectionTimeout);
        this.setFirstConnectionTimeout = 0;
      }

      const online = status && (overrideStatus ?? status.status) === ConnectionStatus.Connected;

      if(this.connecting && online) {
        managers.apiUpdatesManager.forceGetDifference();
      }

      if(online && !this.hadConnect) {
        this.hadConnect = true;
      }

      this.timedOut = !!status && (overrideStatus ?? status.status) === ConnectionStatus.TimedOut;
      this.connecting = !online;
      this.retryAt = status && status.retryAt;
      DEBUG && this.log('connecting', this.connecting);
      this.setState();
    });
  };

  private wrapSetStatusText = (langPackKey: LangPackKey, args?: any[]) => {
    return () => {
      const key = langPackKey === APP_TITLE_KEY ? undefined :
        langPackKey === 'ConnectionStatus.ReconnectIn' || langPackKey === 'ConnectionStatus.ReconnectInPlain' ?
          'ConnectionStatus.Reconnecting' : langPackKey;
      if(key !== this.announcedKey) {
        this.announcedKey = key;
        this.announcement.replaceChildren(...(key ? [i18n(key)] : []));
      }

      this.setTitle(langPackKey, args);
    };
  };

  private isStatusShown() {
    return this.titleKey !== APP_TITLE_KEY;
  }

  private setTitle(langPackKey: LangPackKey, args?: any[]) {
    // * the same words can count down to a new time: offline, a retry fails before `Reconnecting` is ever shown
    const isSame = this.titleKey === langPackKey;
    if(isSame && !args) return;
    this.titleKey = langPackKey;
    const isStatus = this.isStatusShown();
    const element = i18n(langPackKey, args);
    if(isSame && this.status) element.style.fontSize = this.status.style.fontSize;
    this.title.classList.toggle(CONNECTION_STATUS_TITLE_CLASS, isStatus);
    crossfadeContent(this.title, element, isSame ? 'update' : 'crossfade');

    this.status = isStatus ? element : undefined;
    if(!isStatus) {
      this.unobserveTitle?.();
      this.unobserveTitle = undefined;
      return;
    }

    element.classList.add('main-sidebar-title-status');
    this.fitStatus();
    // * the title's width changes with the column's and with the buttons beside it
    this.unobserveTitle ??= observeResize(this.title, this.fitStatus);
  }

  /** The status's size scales with its width, so one reading at whatever size it has says the size it fits at */
  private fitStatus = () => {
    const status = this.status;
    if(!status) return;
    let fontSize: string | undefined;
    sequentialDom.measure(() => {
      if(status !== this.status || !status.isConnected) return;
      const style = getComputedStyle(this.title);
      const titleSize = parseFloat(style.fontSize);
      const available = this.title.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
      const width = status.scrollWidth * titleSize / (parseFloat(status.style.fontSize) || titleSize);
      const size = Math.max(titleSize * MIN_STATUS_SCALE, Math.floor(titleSize * Math.min(1, available / width) * 2) / 2);
      fontSize = size < titleSize ? size + 'px' : '';
    });

    sequentialDom.mutate(() => {
      if(fontSize === undefined || status !== this.status || status.style.fontSize === fontSize) return;
      status.style.fontSize = fontSize;
    });
  };

  private getA(langPackKey: LangPackKey, callback: () => void) {
    const a = document.createElement('a');
    a.classList.add('force-reconnect');
    a.append(i18n(langPackKey));
    attachClickEvent(a, (e) => {
      cancelEvent(e);
      callback();
    });

    return a;
  }

  private setState = () => {
    if(singleInstance.deactivatedReason) {
      return;
    }

    let setText: () => void;
    if(this.connecting) {
      if(this.timedOut) {
        setText = this.wrapSetStatusText('Updating');
      } else if(this.hadConnect) {
        if(this.retryAt !== undefined) {
          const timerSpan = document.createElement('span');
          const retryAt = this.retryAt;
          const setTime = () => {
            const now = Date.now();
            timerSpan.innerText = '' + Math.max(0, Math.round((retryAt - now) / 1000));
            if(now > retryAt) {
              clearInterval(interval);
            }
          };
          const interval = setInterval(setTime, 1e3);
          setTime();

          if(HAVE_RECONNECT_BUTTON) {
            const a = this.getA('ConnectionStatus.Reconnect', () => this.managers.networkerFactory.forceReconnectTimeout());
            setText = this.wrapSetStatusText('ConnectionStatus.ReconnectIn', [timerSpan, a]);
          } else {
            setText = this.wrapSetStatusText('ConnectionStatus.ReconnectInPlain', [timerSpan]);
          }
        } else {
          setText = this.wrapSetStatusText('ConnectionStatus.Reconnecting');
        }
      } else {
        setText = this.wrapSetStatusText('ConnectionStatus.Waiting');
      }
    } else if(this.updating) {
      setText = this.wrapSetStatusText('Updating');
    } else {
      setText = this.wrapSetStatusText(APP_TITLE_KEY);
    }

    DEBUG && this.log('setState', this.connecting || this.updating);
    if(this.rAF) window.cancelAnimationFrame(this.rAF);
    this.rAF = window.requestAnimationFrame(() => {
      this.rAF = 0;
      if(this.setStateTimeout) clearTimeout(this.setStateTimeout);

      const wasVisible = this.isStatusShown();
      const cb = () => {
        if(NO_STATUS) {
          return;
        }

        setText();
        this.setStateTimeout = 0;
        DEBUG && this.log('setState: isShown:', this.connecting || this.updating);
      };

      if(wasVisible) {
        cb();
      } else {
        this.setStateTimeout = window.setTimeout(cb, ConnectionStatusComponent.CHANGE_STATE_DELAY);
      }
    });
  };
}
