import contextMenuController from '@helpers/contextMenuController';
import {attachContextMenuListener} from '@helpers/dom/attachContextMenuListener';
import cancelEvent from '@helpers/dom/cancelEvent';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware, Middleware, MiddlewareHelper} from '@helpers/middleware';
import {Reaction} from '@layer';
import rootScope from '@lib/rootScope';
import {ButtonMenuItemOptionsVerifiable, ButtonMenuSync} from '@components/buttonMenu';
import ChatContextMenu from '@components/chat/contextMenu';
import {ChatReactionsMenu} from '@components/chat/reactionsMenu';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import type {ButtonMenuDirection} from '@components/buttonMenuToggle';
import {getOverlayRoot} from '@helpers/appWindow';
import {positionMenuTrigger} from '@helpers/positionMenu';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import verifyMenuItem from '@helpers/verifyMenuItem';
import I18n from '@lib/langPack';

/**
 * A send button's menu lives in the overlay root like every other menu, placed against the button:
 * inside the composer or a popup it would be cut off by whatever clips them. Not being inside them, it
 * does not go away with them either, so it closes when `middleware` (its owner's) is cleaned
 */
export function mountSendMenu(element: HTMLElement, trigger: HTMLElement, direction: ButtonMenuDirection, middleware: Middleware) {
  getOverlayRoot().append(element);
  positionMenuTrigger(trigger, element, direction, {bottom: 8});
  middleware.onClean(() => {
    if(element.classList.contains('active')) contextMenuController.close();
  });
}

export default class SendMenu {
  private type: 'schedule' | 'reminder';
  private isPaid: boolean;
  private sendOptions: boolean;
  private isTargetCurrent: () => boolean;
  private openings = 0;
  private middlewareHelper: MiddlewareHelper;
  private element: HTMLElement;

  constructor(private options: {
    onSilentClick: () => void,
    onScheduleClick: () => void,
    onSendWhenOnlineClick?: () => void,
    middleware: Middleware,
    openSide: ButtonMenuDirection,
    onContextElement: HTMLElement,
    onOpen?: () => boolean,
    onToggle?: (open: boolean) => void,
    canSendWhenOnline?: () => boolean | Promise<boolean>,
    withEffects?: () => boolean,
    // * no room past the menu's end: the effects bar keeps over the menu, with no bubble at the button
    effectsWithinMenu?: () => boolean,
    effect?: () => DocId | undefined,
    onEffect?: (effect?: DocId) => void,
    aiSendStyleLabel?: () => string | undefined,
    onSendWithoutAiStyleClick?: () => void,
    onRemoveAiStyleClick?: () => void,
    canDictate?: () => boolean,
    onDictationClick?: () => void,
    /**
     * What the menu opens for (a composer's chat and topic), taken as it is asked for: a menu built for one is neither
     * shown nor acted on once its owner went to another meanwhile (`Chat` is reused across peers)
     */
    captureTarget?: () => () => boolean
  }) {
    this.middlewareHelper = options.middleware.create();
    this.createMenu();
  }

  public close() {
    if(this.element?.classList.contains('active')) contextMenuController.close();
  }

  public setPeerParams(params: {peerId: PeerId, isPaid: boolean}) {
    this.type = params.peerId === rootScope.myId ? 'reminder' : 'schedule';
    this.isPaid = params.isPaid;
  }

  private createButtons(): ButtonMenuItemOptionsVerifiable[] {
    const turnOffAiSendStyle: ButtonMenuItemOptionsVerifiable = {
      icon: 'edit_stars',
      text: 'AiEditor.ApplyOnSend.TurnOff',
      textArgs: [''],
      onClick: this.options.onRemoveAiStyleClick,
      verify: () => {
        const label = this.options.aiSendStyleLabel?.();
        if(!label) return false;
        const textElement = turnOffAiSendStyle.textElement;
        if(textElement) {
          (I18n.weakMap.get(textElement) as I18n.IntlElement)?.update({args: [label]});
        }
        return true;
      }
    };

    const buttons: ButtonMenuItemOptionsVerifiable[] = [{
      icon: 'mute',
      text: 'Chat.Send.WithoutSound',
      onClick: this.options.onSilentClick,
      verify: () => this.type === 'schedule'
    }, {
      icon: 'schedule',
      text: 'Chat.Send.ScheduledMessage',
      onClick: this.options.onScheduleClick,
      verify: () => this.type === 'schedule' && !this.isPaid
    }, {
      icon: 'schedule',
      text: 'Chat.Send.SetReminder',
      onClick: this.options.onScheduleClick,
      verify: () => this.type === 'reminder'
    }, {
      icon: 'online',
      text: 'Schedule.SendWhenOnline',
      onClick: this.options.onSendWhenOnlineClick,
      verify: async() => this.type === 'schedule' && !!(await this.options.canSendWhenOnline?.()) && !this.isPaid
    }, {
      icon: 'send2',
      text: 'AiEditor.ApplyOnSend.SendAsIs',
      onClick: this.options.onSendWithoutAiStyleClick,
      verify: () => !!this.options.aiSendStyleLabel?.()
    }, turnOffAiSendStyle, {
      icon: 'crossround',
      text: 'Effect.Remove',
      danger: true,
      onClick: () => this.options.onEffect?.(undefined),
      verify: () => !!this.options.effect?.()
    }];

    buttons.forEach((button) => {
      const verify = button.verify;
      button.verify = () => this.sendOptions && (verify ? verify() : true);
    });

    if(this.options.onDictationClick) {
      buttons.splice(buttons.length - 1, 0, {
        icon: 'transcribe',
        text: 'SpeechToText.FeatureDictationTitle',
        onClick: this.options.onDictationClick,
        verify: () => !!this.options.canDictate?.()
      });
    }

    buttons.forEach((button) => {
      const onClick = button.onClick;
      if(!onClick) return;
      button.onClick = (e) => {
        if(this.isTargetCurrent?.() === false) {
          contextMenuController.close();
          return;
        }

        return onClick(e);
      };
    });

    return buttons;
  }

  private createMenu() {
    this.middlewareHelper.clean();
    const menuMiddleware = this.middlewareHelper.get();

    const listenerSetter = new ListenerSetter();
    menuMiddleware.onClean(() => {
      listenerSetter.removeAll();
    });

    const buttons = this.createButtons();
    const element = this.element = ButtonMenuSync({buttons, listenerSetter});
    element.classList.add('menu-send', this.options.openSide);

    attachContextMenuListener({
      element: this.options.onContextElement,
      callback: async(e) => {
        const managers = bindManagersToSession(rootScope.managers);
        const isTargetCurrent = this.options.captureTarget?.() ?? (() => true);
        const sendOptions = !this.options.onOpen || this.options.onOpen();
        if(!sendOptions && !this.options.canDictate?.()) {
          return;
        }

        const opening = ++this.openings;
        this.sendOptions = sendOptions;

        cancelEvent(e);
        // * kept to this opening until it is shown: the rows are shared by every opening, and one let go of below changes
        // * none of them under the menu another opening shows
        const shown = await Promise.all(buttons.map((button) => verifyMenuItem(button)));

        const middlewareHelper = getMiddleware();
        const middleware = middlewareHelper.get();

        const reactionsMenuPosition = 'horizontal';
        let reactionsMenu: ChatReactionsMenu | undefined;
        const reactionsMiddlewareHelper = middleware.create();
        if(sendOptions && this.options.withEffects?.()) {
          const menu: ChatReactionsMenu = reactionsMenu = new ChatReactionsMenu({
            managers,
            type: reactionsMenuPosition,
            middleware: reactionsMiddlewareHelper.get(),
            onFinish: async(reaction) => {
              contextMenuController.close();
              reaction = await reaction;
              if(!reaction) {
                return;
              }

              const stickerDocId = (reaction as Reaction.reactionCustomEmoji).document_id;
              if(!rootScope.premium && !menu.freeCustomEmoji.has(stickerDocId)) {
                hotReloadGuard.showPremiumPopup({feature: 'effects'});
                return;
              }

              const availableEffects = await managers.appReactionsManager.getAvailableEffects();
              const availableEffect = availableEffects.find((effect) => effect.effect_sticker_id === stickerDocId);
              if(availableEffect) {
                this.options.onEffect?.(availableEffect.id);
              }
            },
            isEffects: true
          });

          await menu.init();
        }

        // * the button may have changed while the menu was being built: the owner went away, a later opening began, or the
        // * menu is no longer opened by it (for the send, nor for Dictation); the send's options came (what they are was
        // * not asked); or they went (a bot started streaming and the button is Stop): Dictation alone then, never a send
        // * from that button
        const sendOptionsNow = !this.options.onOpen || this.options.onOpen();
        if(
          opening !== this.openings ||
          !menuMiddleware() ||
          !isTargetCurrent() ||
          !shown.some(Boolean) ||
          (!sendOptionsNow && !this.options.canDictate?.()) ||
          (sendOptionsNow && !sendOptions)
        ) {
          middlewareHelper.destroy();
          return;
        }

        this.isTargetCurrent = isTargetCurrent;
        this.sendOptions = sendOptions;
        buttons.forEach((button, i) => button.element?.classList.toggle('hide', !shown[i]));
        if(!sendOptionsNow && sendOptions) {
          this.sendOptions = false;
          buttons.forEach((button) => button.element?.classList.toggle('hide', button.verify?.() !== true));
          reactionsMiddlewareHelper.destroy();
          reactionsMenu = undefined;
        }
        if(buttons.every((button) => !button.element || button.element.classList.contains('hide'))) {
          middlewareHelper.destroy();
          return;
        }

        const trigger = this.options.onContextElement;
        element.classList.toggle('effects-within-menu', !!this.options.effectsWithinMenu?.());
        mountSendMenu(element, trigger, this.options.openSide, menuMiddleware);
        const reactionsCallbacks = reactionsMenu && ChatContextMenu.appendReactionsMenu({element: element, reactionsMenu, reactionsMenuPosition});

        this.options.onToggle?.(true);
        contextMenuController.openBtnMenu(element, () => {
          this.options.onToggle?.(false);
          reactionsCallbacks?.onClose();
          middlewareHelper.destroy();
          // * not when it closes because its owner is being destroyed
          if(menuMiddleware()) this.createMenu();
          setTimeout(() => {
            element.remove();
          }, 400);
        }, trigger);

        reactionsCallbacks?.onAfterInit();
      },
      listenerSetter
    });
  }
};
