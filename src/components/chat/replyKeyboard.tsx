import type ChatInput from '@components/chat/input';
import {ReplyMarkup} from '@layer';
import rootScope from '@lib/rootScope';
import ListenerSetter from '@helpers/listenerSetter';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {getHeavyAnimationPromise} from '@hooks/useHeavyAnimationCheck';
import safeAssign from '@helpers/object/safeAssign';
import {AppManagers} from '@lib/managers';
import Scrollable, {ScrollableContextValue} from '@components/scrollable2';
import wrapKeyboardButton from '@components/wrappers/keyboardButton';
import {Middleware, MiddlewareHelper} from '@helpers/middleware';
import {For} from 'solid-js';
import {render} from 'solid-js/web';
import ReplyMarkupLayout from '@components/chat/bubbleParts/replyMarkupLayout';
import {ChatType} from '@components/chat/chatType';
import isForceReplyMarkup from '@appManagers/utils/messages/isForceReplyMarkup';
import EventListenerBase from '@helpers/eventListenerBase';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import ensureButtonSemantics from '@helpers/dom/ensureButtonSemantics';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {getFocusableElements} from '@helpers/dom/focusTrap';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import {_i18n} from '@lib/langPack';
import Modes from '@config/modes';
import liteMode from '@helpers/liteMode';
import noop from '@helpers/noop';
import {KEYBOARD_DURATION} from '@components/chat/keyboardTiming';
import {canSlideComposer, slideComposer} from '@components/chat/composerSlide';
import mediaSizes, {ScreenSize} from '@helpers/mediaSizes';
import {APP_TABS, LEFT_COLUMN_ACTIVE_CLASSNAME, RIGHT_COLUMN_ACTIVE_CLASSNAME} from '@lib/appColumns';
import overlayCounter from '@helpers/overlayCounter';
import contextMenuController from '@helpers/contextMenuController';

let keyboardId = 0;
export {KEYBOARD_DURATION} from '@components/chat/keyboardTiming';
export const KEYBOARD_FADE_IN = 200;

export default class ReplyKeyboard extends EventListenerBase<{
  open: () => void,
  close: () => void
}> {
  private static BASE_CLASS = 'reply-keyboard';
  private element: HTMLElement;
  private appendTo: HTMLElement;
  private listenerSetter: ListenerSetter;
  private managers: AppManagers;
  private btnHover: HTMLElement;
  private peerId: PeerId;
  private chatInput: ChatInput;
  private scrollable: ScrollableContextValue;
  private middlewareHelper: MiddlewareHelper;
  private ephemeralMode = false;
  private active = false;
  private navigationItem: NavigationItem | undefined;
  private resizeObserver: ResizeObserver;
  private height = 0;
  private slide: Animation | undefined;
  private slideEndHeight: number | undefined;
  private seenMid: number | undefined;
  private seenHidden: boolean;
  private autoShowPending = false;
  private restore: {mid: number | undefined, hidden: boolean} | undefined;

  constructor(options: {
    listenerSetter: ListenerSetter,
    managers: AppManagers,
    appendTo: HTMLElement,
    btnHover: HTMLElement,
    chatInput: ChatInput,
    middleware: Middleware
  }) {
    super(false);
    safeAssign(this, options);

    this.element = document.createElement('div');
    this.element.classList.add(ReplyKeyboard.BASE_CLASS);
    this.element.id = `${ReplyKeyboard.BASE_CLASS}-${++keyboardId}`;
    this.element.setAttribute('role', 'group');
    _i18n(this.element, 'General.Keyboard', undefined, 'aria-label');

    this.middlewareHelper = options.middleware.create();
    this.appendTo.append(this.element);

    const button = this.btnHover;
    ensureButtonSemantics(button);
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', this.element.id);
    attachClickEvent(button, (event) => {
      const byKeyboard = Modes.a11y && event.type === 'click' && (event as MouseEvent).detail === 0;
      this.toggleByUser(undefined, byKeyboard);
    }, {listenerSetter: this.listenerSetter});

    this.listenerSetter.add(rootScope)('history_reply_markup', async({peerId}) => {
      if(this.peerId === peerId) {
        if(await this.checkAvailability()) {
          const replyMarkup = this.getReplyMarkup() as ReplyMarkup.replyKeyboardMarkup;
          const spent = replyMarkup.pFlags.hidden && !(replyMarkup.mid === this.seenMid && this.seenHidden);
          if(this.isActive() && spent) this.toggle(false);
          else if(this.isActive()) {
            await this.render();
            this.updateDismissal();
          }
          else if(this.getReplyMarkup().mid !== this.seenMid) this.autoShow();
        }

        this.see();
        this.chatInput.updateKeyboardPlaceholder();

        getHeavyAnimationPromise().then(() => {
          this.checkForceReply();
        });
      }
    });

    // * once the change is made: what it registers stands over the chat's own entry, which is pushed after the event
    const {appImManager} = this.chatInput.chat;
    this.listenerSetter.add(appImManager)('chat_changing', ({to}) => {
      queueMicrotask(() => this.onShownChange(to === this.chatInput.chat && this.isChatShown()));
    });
    this.listenerSetter.add(appImManager)('tab_changing', (tabId) => {
      queueMicrotask(() => this.onShownChange(this.isChatShown(tabId)));
    });
    this.listenerSetter.add(overlayCounter)('change', (isActive) => {
      if(!isActive) this.onShownChange(this.isChatShown());
    });
    // Context menus sit outside `overlayCounter` and keep Escape while open, so retry when the menu closes.
    this.listenerSetter.add(contextMenuController)('toggle', (open) => {
      if(!open) this.onShownChange(this.isChatShown());
    });
    // Crossing the handheld breakpoint can reveal the chat without a chat or tab change.
    this.listenerSetter.add(mediaSizes)('changeScreen', () => {
      this.onShownChange(this.isChatShown());
    });

    options.middleware.onDestroy(() => {
      this.resizeObserver?.disconnect();
      this.slide?.cancel();
      if(this.navigationItem) appNavigationController.removeItem(this.navigationItem);
    });
  }

  public isActive() {
    return this.active;
  }

  private see() {
    const replyMarkup = this.getReplyMarkup() as ReplyMarkup.replyKeyboardMarkup;
    this.seenMid = replyMarkup.mid;
    this.seenHidden = !!replyMarkup.pFlags?.hidden;
  }

  // * a persistent keyboard of a bot's own chat is not closed by the user (iOS, Android and desktop alike):
  // * it has no button to close it while it is shown, and Escape leaves it
  public isPermanent() {
    return this.active && this.isPersistent(this.getReplyMarkup());
  }

  private isPersistent(replyMarkup: ReplyMarkup) {
    const {chat} = this.chatInput;
    return !!(replyMarkup as ReplyMarkup.replyKeyboardMarkup).pFlags?.persistent && chat.peerId.isUser() && chat.isBot;
  }

  private isClosedByUser(replyMarkup: ReplyMarkup) {
    const {chat} = this.chatInput;
    const key = chat.historyStorage?.key;
    return key !== undefined && chat.appState.closedReplyKeyboards?.[key] === replyMarkup.mid;
  }

  public toggleByUser(enable = !this.active, byKeyboard?: boolean, evenPermanent?: boolean) {
    if(enable === this.active || (!enable && !evenPermanent && this.isPermanent())) {
      return;
    }

    const {chat} = this.chatInput;
    const key = chat.historyStorage?.key;
    if(key) {
      if(!enable) {
        const mid = this.getReplyMarkup().mid;
        if(mid !== undefined) chat.setAppState('closedReplyKeyboards', key, mid);
      } else if(chat.appState.closedReplyKeyboards?.[key] !== undefined) {
        chat.setAppState('closedReplyKeyboards', key, undefined);
      }
    }
    return this.toggle(enable, byKeyboard);
  }

  /**
   * Opens the keyboard by itself, as iOS and Android do when one comes and when the chat opens: not over what the user
   * is writing or editing, not a single-use one used up, not one the user closed - a persistent one neither, as what puts
   * it away for the device's keyboard is no closing (`giveWayToDeviceKeyboard`)
   */
  public autoShow(animate = true) {
    const replyMarkup = this.getReplyMarkup() as ReplyMarkup.replyKeyboardMarkup;
    if(
      this.active ||
      !this.isAvailable(replyMarkup) ||
      replyMarkup.pFlags.hidden ||
      this.isClosedByUser(replyMarkup)
    ) {
      return;
    }

    if(!this.isFieldFree()) {
      this.autoShowPending = true;
      return;
    }

    if(this.chatInput.canShowReplyKeyboardItself()) {
      return this.toggle(true, false, animate);
    }
  }

  private isFieldFree(shown = this.isChatShown()) {
    return shown &&
      !this.isCovered() &&
      !this.chatInput.isEmoticonsOpen() &&
      this.chatInput.canShowReplyKeyboard();
  }

  private isCovered() {
    return overlayCounter.isOverlayActive || contextMenuController.isOpened();
  }

  private retry(animate = true, shown?: boolean) {
    if(this.active) {
      this.autoShowPending = false;
      this.restore = undefined;
      return;
    }

    if(!this.isFieldFree(shown)) {
      return;
    }

    const {restore} = this;
    const replyMarkup = this.getReplyMarkup() as ReplyMarkup.replyKeyboardMarkup;
    this.restore = undefined;
    if(
      restore &&
      replyMarkup.mid === restore.mid &&
      this.isAvailable(replyMarkup) &&
      (restore.hidden || !replyMarkup.pFlags.hidden)
    ) {
      this.autoShowPending = false;
      return this.toggle(true, false, animate);
    }

    if(this.autoShowPending) {
      this.autoShowPending = false;
      return this.autoShow(animate);
    }
  }

  public giveWayToDeviceKeyboard() {
    if(this.isPermanent()) this.toggle(false);
    else this.toggleByUser(false);
  }

  public suspend(animate = true) {
    if(!this.active) {
      if(!animate) this.toggle(false, false, false);
      return;
    }

    const replyMarkup = this.getReplyMarkup() as ReplyMarkup.replyKeyboardMarkup;
    this.restore = {mid: replyMarkup.mid, hidden: !!replyMarkup.pFlags.hidden};
    this.toggle(false, false, animate);
  }

  public resume() {
    this.retry();
  }

  private isChatShown(tabId?: APP_TABS) {
    const {chat} = this.chatInput;
    if(!chat.peerId || chat.appImManager.chat !== chat || mediaSizes.activeScreen !== ScreenSize.mobile) {
      return !!chat.peerId && chat.appImManager.chat === chat;
    }

    if(tabId !== undefined) {
      return tabId === APP_TABS.CHAT;
    }

    const {classList} = document.body;
    return !classList.contains(LEFT_COLUMN_ACTIVE_CLASSNAME) && !classList.contains(RIGHT_COLUMN_ACTIVE_CLASSNAME);
  }

  private onShownChange(shown: boolean) {
    this.updateDismissal(shown);
    if(shown) this.retry(false, shown);
  }

  private updateDismissal(shown = this.isChatShown()) {
    if(this.active && shown && !this.isPermanent()) {
      // * not over a popup's or a menu's Escape: once that is gone (`onShownChange`)
      if(!this.navigationItem && !this.isCovered()) appNavigationController.pushItem(this.navigationItem = {
        type: 'dropdown',
        noBlurOnPop: true,
        onPop: () => {
          this.toggleByUser(false);
        },
        // * a chat's own entry, pushed once it is shown, goes under it (`AppImManager.chatsSelectTab`)
        context: this.chatInput.chat
      });
    } else if(this.navigationItem) {
      appNavigationController.removeItem(this.navigationItem);
      this.navigationItem = undefined;
    }

    this.chatInput.updateReplyMarkupToggle();
  }

  public async toggle(enable = !this.active, byKeyboard?: boolean, animate = true) {
    if(enable === this.active) {
      if(!enable && !animate && this.slide) {
        this.settle();
        this.chatInput.chat.setChatInputKeyboardHeight(0);
      }

      return;
    }

    this.active = enable;
    this.btnHover.setAttribute('aria-expanded', '' + enable);
    // * closing, it takes no press while it goes down (_replyKeyboard.scss), nor focus with the layer (below)
    this.element.classList.toggle('active', enable);
    if(enable && Modes.a11y) this.element.inert = false;
    this.settle();

    if(enable) {
      this.dispatchEvent('open');
      if(IS_TOUCH_SUPPORTED) {
        blurActiveElement();
      }

      await this.render();
      if(!this.active) {
        return;
      }

      this.element.classList.add('is-shown');
      this.observeHeight();
      this.setHeight(this.element.offsetHeight, animate);

      this.updateDismissal();

      if(byKeyboard) {
        this.element.ownerDocument.defaultView?.requestAnimationFrame(() => {
          if(this.active) getFocusableElements(this.element)[0]?.focus();
        });
      }
    } else {
      this.dispatchEvent('close');
      this.updateDismissal();

      // * the keyboard is gone once it has gone down: what had focus in it, or on its button, would be left with
      // * nothing - the button, unless it went with it (text in the field, `ChatInput.updateReplyMarkupToggle`): the field
      const {activeElement} = this.element.ownerDocument;
      if(Modes.a11y && (this.element.contains(activeElement) || activeElement === this.btnHover)) {
        if(this.btnHover.classList.contains('show')) this.btnHover.focus();
        else this.chatInput.focusMessageInput();
      }

      if(Modes.a11y) this.element.inert = true;

      this.setHeight(0, animate);
    }
  }

  private setHeight(height: number, animate = true) {
    const was = this.height;
    const from = was || this.handedRoom;
    this.handedRoom = 0;
    if(was === height && from === height) {
      if(!height) this.element.classList.remove('is-shown');
      return;
    }

    this.height = height;
    const composer = this.chatInput.chatInput;
    const motion = animate && canSlideComposer(composer);
    this.chatInput.chat.setChatInputKeyboardHeight(height, motion ? KEYBOARD_DURATION : undefined);

    if(!motion || (was && height) || from === height) {
      if(!height) this.element.classList.remove('is-shown');
      else if(!was && animate && liteMode.isAvailable('animations')) {
        this.element.animate([{opacity: 0}, {opacity: 1}], {duration: KEYBOARD_FADE_IN});
      }

      return;
    }

    const animation = this.slide = height ?
      slideComposer(composer, height - from, 0) :
      slideComposer(composer, 0, was);
    animation.finished.then(() => {
      if(this.slide === animation) this.settle();
    }, noop);
  }

  private handedRoom = 0;

  public takeOverRoom() {
    this.handedRoom = this.chatInput.chat.handOverChatInputRoom('keyboard');
  }

  private settle() {
    const animation = this.slide;
    if(!animation) {
      return;
    }

    this.slide = undefined;
    if(!this.height) this.element.classList.remove('is-shown');
    animation.cancel();

    const height = this.slideEndHeight;
    this.slideEndHeight = undefined;
    if(this.active && height) this.setHeight(height, false);
  }

  private observeHeight() {
    if(this.resizeObserver) {
      return;
    }

    this.resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      const height = Math.round(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
      this.scrollable?.onSizeChange();
      if(!this.active || !height) return;
      if(this.slide) this.slideEndHeight = height;
      else this.setHeight(height, false);
    });
    this.resizeObserver.observe(this.element);
  }

  /**
   * A force reply has the field answer its message while it is the last and unanswered (desktop's `_kbReplyTo`): as the
   * chat opens or hears of keyboards, if the field answers nothing else and edits nothing. Not once the user has
   * dropped that answer (`onReplyDropped`): only what the user does is remembered, never that it was set - a field
   * no one sees (a preview, a chat closed or switched away meanwhile) sets it as well, and is cleared
   */
  public checkForceReply() {
    const replyMarkup = this.getReplyMarkup();
    const {chatInput} = this;
    const key = chatInput.chat.historyStorage?.key;
    if(
      !this.ephemeralMode &&
      isForceReplyMarkup(replyMarkup) &&
      !replyMarkup.pFlags.hidden &&
      (!key || chatInput.chat.appState.droppedForceReplies?.[key] !== replyMarkup.mid) &&
      !chatInput.replyToMsgId &&
      !chatInput.editMsgId
    ) {
      chatInput.initMessageReply({replyToMsgId: replyMarkup.mid}, true);
    }
  }

  public onReplyDropped(mid: number, peerId?: PeerId) {
    const replyMarkup = this.getReplyMarkup();
    const {chat} = this.chatInput;
    if(!isForceReplyMarkup(replyMarkup) || replyMarkup.mid !== mid || (peerId && peerId !== chat.peerId)) {
      return;
    }

    if(chat.historyStorage) {
      chat.setAppState('droppedForceReplies', chat.historyStorage.key, mid);
    }
    if(this.active) this.toggleByUser(false);
  }

  public getPlaceholder(replyToMsgId: number, replyToPeerId?: PeerId) {
    const replyMarkup = this.getReplyMarkup() as ReplyMarkup.replyKeyboardMarkup | ReplyMarkup.replyKeyboardForceReply;
    const answersIt = replyToMsgId && replyToMsgId === replyMarkup.mid &&
      (!replyToPeerId || replyToPeerId === this.chatInput.chat.peerId);
    if(
      !this.ephemeralMode &&
      replyMarkup.placeholder &&
      (this.active || answersIt)
    ) {
      return replyMarkup.placeholder;
    }
  }

  private getReplyMarkup(): ReplyMarkup {
    const {chat} = this.chatInput;
    // the welcome messages section shares the chat's history storage, yet a bot's keyboard or
    // force-reply there is not for writing templates (desktop and Android have none in it).
    // A topic or a comment thread shows the keyboard of its own last bot message, not the
    // chat's: its storage keeps that one (desktop's replies keyboard, Android's per-topic one)
    const replyMarkup = chat.type !== ChatType.Welcome &&
      chat.historyStorage?.replyMarkup;
    return replyMarkup || {
      _: 'replyKeyboardHide',
      pFlags: {}
    };
  }

  public async render(_replyMarkup?: ReplyMarkup.replyKeyboardMarkup) {
    const replyMarkup = _replyMarkup ?? (await this.getReplyMarkup() as ReplyMarkup.replyKeyboardMarkup);

    this.middlewareHelper.clean();
    this.element.classList.toggle('is-stretched', !replyMarkup.pFlags?.resize);

    // * and is remembered so, as one the user closed, a persistent one too: a contact or a place sent by it is no text to
    // * mark it answered (`AppMessagesManager.mergeReplyKeyboard`), and it would open by itself again with the chat
    // * only while its chat is on screen: a text waits to be let through before the keyboard goes
    const {chat} = this.chatInput;
    const key = chat.historyStorage?.key;
    const onClick = replyMarkup.pFlags?.single_use ? () => {
      if(chat.historyStorage?.key === key) this.toggleByUser(false, false, true);
    } : undefined;
    const dispose = render(() => (
      <Scrollable
        class={ReplyKeyboard.BASE_CLASS + '-scrollable'}
        relative
        withBorders="manual"
        contextRef={(scrollable) => this.scrollable = scrollable}
      >
        <ReplyMarkupLayout>
          <For each={replyMarkup.rows}>
            {(row) => (
              <ReplyMarkupLayout.Row class={ReplyKeyboard.BASE_CLASS + '-row'}>
                <For each={row.buttons}>
                  {(button) => (
                    wrapKeyboardButton({
                      button,
                      chat: this.chatInput.chat,
                      replyMarkup,
                      wrapOptions: {
                        textColor: 'white'
                      },
                      onClick
                    })
                  )}
                </For>
              </ReplyMarkupLayout.Row>
            )}
          </For>
        </ReplyMarkupLayout>
      </Scrollable>
    ), this.element);
    this.middlewareHelper.get().onClean(dispose);
  }

  private isAvailable(replyMarkup: ReplyMarkup) {
    return !this.ephemeralMode &&
      replyMarkup._ !== 'replyKeyboardHide' &&
      // a force-reply inline markup is tracked as the last keyboard, but it is drawn in
      // its own bubble — there is no panel to open for it
      replyMarkup._ !== 'replyInlineMarkup' &&
      !!(replyMarkup as ReplyMarkup.replyKeyboardMarkup).rows?.length;
  }

  public async checkAvailability(replyMarkup?: ReplyMarkup) {
    if(replyMarkup === undefined) {
      replyMarkup = await this.getReplyMarkup();
    }

    const hide = !this.isAvailable(replyMarkup);
    this.btnHover.classList.toggle('hide', hide);

    if(hide) {
      this.toggle(false);
    }

    return !hide;
  }

  public setEphemeralMode(ephemeralMode: boolean) {
    this.ephemeralMode = ephemeralMode;
    this.checkAvailability();
    this.chatInput.updateKeyboardPlaceholder();
  }

  public setPeer(peerId: PeerId) {
    this.peerId = peerId;

    this.autoShowPending = false;
    this.restore = undefined;
    this.toggle(false, false, false);
    this.checkAvailability();
    this.see();
    this.checkForceReply();
  }
}
