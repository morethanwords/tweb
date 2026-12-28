import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import handleTabSwipe from '@helpers/dom/handleTabSwipe';
import liteMode from '@helpers/liteMode';
import safeAssign from '@helpers/object/safeAssign';
import pause from '@helpers/schedulers/pause';
import noop from '@helpers/noop';
import {AppManagers} from '@lib/managers';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {logger} from '@lib/logger';
import {AutonomousDialogListBase} from '@components/autonomousDialogList/base';
import type {DialogsSelectionBase} from '@components/dialogsSelectionBase';
import ButtonIcon from '@components/buttonIcon';
import Icon from '@components/icon';
import {MAX_SIDEBAR_WIDTH} from '@helpers/updateColumnWidths';
import SetTransition from '@components/singleTransition';
import {SliderSuperTabEventable} from '@components/sliderTab';
import {Register} from '@components/forumTab/register';
import rootScope from '@lib/rootScope';
import {isDialog} from '@lib/appManagers/utils/dialogs/isDialog';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';


export class ForumTab extends SliderSuperTabEventable {
  public static register: Register<PeerId, typeof ForumTab> = new Register;


  public rows: HTMLElement;
  public subtitle: HTMLElement;
  public headerAvatar: HTMLElement;

  public peerId: PeerId;
  private firstTime: boolean;

  protected log: ReturnType<typeof logger>;

  public xd?: AutonomousDialogListBase;

  protected selection?: DialogsSelectionBase;

  public async toggle(value: boolean) {
    if(this.triggerAsyncInit) {
      await this.triggerAsyncInit();
      // Back may have started the closing transition while the list was opening.
      if(value && hotReloadGuard.appDialogsManager.forumTab !== this) return;
    }

    SetTransition({
      element: this.container,
      className: 'is-visible',
      forwards: value,
      duration: 300,
      onTransitionEnd: !value ? () => {
        this.onCloseAfterTimeout();
      } : undefined,
      useRafs: this.firstTime ? (this.firstTime = false, 2) : undefined
    });
  }

  private isOpening: boolean;
  private closeWhenOpen: boolean;

  public async open(...args: Parameters<typeof this['init']>) {
    this.isOpening = true;
    try {
      await super.open(...args);
    } finally {
      this.isOpening = false;
    }

    if(this.closeWhenOpen) {
      this._close();
    }
  }

  /** Closes once: another reason to close while it is going, or after Back took it, leaves the tab be. */
  protected _close = () => {
    if(!this.slider) {
      hotReloadGuard.appDialogsManager.toggleForumTab(undefined, this);
    } else if(this.isOpening) {
      this.closeWhenOpen = true;
    } else {
      this.slider.closeTabIfOpen(this);
    }
  };

  protected syncInit(): void {
    this.listenerSetter.add(rootScope)('dialog_drop', (dialog) => {
      if(isDialog(dialog) && this.peerId === dialog.peerId) {
        this._close();
      }
    });
  }

  /**
   * After a gap too long to catch up on, the worker drops what it kept of the list: it is read anew
   * @param hasAllChatsRow the list begins with the pinned row of the whole chat
   * @param isKeptOnReload the worker drops the list only with all the chats, not as this one is read anew
   */
  protected resetListAfterGap(hasAllChatsRow: boolean, onReset?: () => void, isKeptOnReload?: boolean) {
    const reset = async(isDialogDropped: boolean) => {
      const managers = bindManagersToSession(this.managers);
      const middleware = this.middlewareHelper.get();
      this.xd?.fullReset();
      onReset?.();
      if(!hasAllChatsRow) {
        return;
      }

      // the reset took the row away too
      if(isDialogDropped) {
        await managers.appMessagesManager.reloadConversation(this.peerId).catch(noop);
      }

      if(middleware()) {
        this.xd?.sortedList.addPinned(this.peerId);
      }
    };

    this.listenerSetter.add(rootScope)('state_cleared', () => {
      reset(true);
    });

    if(isKeptOnReload) {
      return;
    }

    this.listenerSetter.add(rootScope)('history_reload', (peerId) => {
      if(this.peerId === peerId) {
        reset(false); // the worker has read the dialog again before it
      }
    });
  }

  protected async asyncInit(): Promise<void> {
    this.xd?.onChatsScroll();
  }

  protected async onSearchClick() {
    hotReloadGuard.appSidebarLeft.closeEverythingInside();
    if(liteMode.isAvailable('animations')) await pause(400);
    hotReloadGuard.appSidebarLeft.initSearch().openWithPeerId(this.peerId);
  }

  public init(options: {
    peerId: PeerId,
    managers: AppManagers
  }) {
    safeAssign(this, options);

    this.log = logger('FORUM');
    this.firstTime = true;
    this.container.classList.add('topics-container');

    const isFloating = !this.slider;
    if(isFloating) {
      this.closeBtn.replaceChildren(Icon('close'));
      this.container.classList.add('active', 'is-floating');

      attachClickEvent(this.closeBtn, this._close, {listenerSetter: this.listenerSetter});
    }

    this.rows = document.createElement('div');
    this.rows.classList.add('sidebar-header__rows');

    this.subtitle = document.createElement('div');
    this.subtitle.classList.add('sidebar-header__subtitle');

    this.title.replaceWith(this.rows);
    this.rows.append(this.title, this.subtitle);

    if(IS_TOUCH_SUPPORTED) {
      handleTabSwipe({
        element: this.container,
        onSwipe: this._close,
        middleware: this.middlewareHelper.get()
      });
    }

    const searchButton = ButtonIcon('search');
    attachClickEvent(searchButton, () => this.onSearchClick());

    this.header.append(searchButton);

    this.syncInit();

    if(this.xd) {
      this.xd.getRectFromForPlaceholder = this.getRectFromForPlaceholder;
    }

    if(!isFloating) {
      return this.triggerAsyncInit?.();
    }
  }

  protected createHeaderAvatar() {
    const avatar = document.createElement('div');
    avatar.classList.add('sidebar-header__avatar');
    this.rows.before(avatar);
    return this.headerAvatar = avatar;
  }

  protected getRectFromForPlaceholder = () => {
    const isFloating = !this.slider;

    return (): DOMRectEditable => {
      const sidebarRect = hotReloadGuard.appSidebarLeft.rect;
      const paddingY = 56;
      const paddingX = isFloating ? 80 : 0;
      const isCollapsed = hotReloadGuard.appSidebarLeft.isCollapsed();
      const originalWidth = isCollapsed ? MAX_SIDEBAR_WIDTH : sidebarRect.width;
      const width = isFloating ? originalWidth - paddingX : originalWidth;

      return {
        top: paddingY,
        right: sidebarRect.right,
        bottom: 0,
        left: paddingX,
        width,
        height: sidebarRect.height - paddingY
      };
    };
  }

  public triggerAsyncInit?(): Promise<void> {
    this.triggerAsyncInit = undefined;

    return this.asyncInit();
  }

  public onCloseAfterTimeout() {
    super.onCloseAfterTimeout();
    this.selection?.cleanup();
    this.xd?.destroy();
  }
}
