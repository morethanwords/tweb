import {Accessor, createSignal, Show} from 'solid-js';
import {hexToRgb, calculateLuminance, getTextColor, calculateOpacity, rgbaToRgb, rgbIntToHex, mixColors, rgbaToHexa} from '@helpers/color';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import {isWebPageUrl} from '@lib/richTextProcessor/matchUrlProtocol';
import ListenerSetter from '@helpers/listenerSetter';
import safeAssign from '@helpers/object/safeAssign';
import themeController from '@helpers/themeController';
import {AttachMenuBot, BotInfo, DataJSON, WebViewResult, Document, MessagesPreparedInlineMessage, Update} from '@layer';
import {InternalLink, INTERNAL_LINK_TYPE} from '@lib/internalLink';
import {AppManagers} from '@lib/managers';
import getAttachMenuBotIcon from '@appManagers/utils/attachMenuBots/getAttachMenuBotIcon';
import I18n, {i18n} from '@lib/langPack';
import Modes from '@config/modes';
import {LEFT_COLUMN_ACTIVE_CLASSNAME} from '@lib/appColumns';
import {ChatType} from '@components/chat/chatType';
import {EmojiTextTsx} from '@lib/richTextProcessor/wrapEmojiText';
import wrapEmojiTextSpan from '@lib/richTextProcessor/wrapEmojiTextSpan';
import rootScope from '@lib/rootScope';
import {TelegramWebViewEventMap, AnyFunction, TelegramWebViewSendEventMap} from '@types';
import ButtonTsx from '@components/buttonTsx';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import confirmationPopup from '@components/confirmationPopup';
import requestPhone from '@components/requestPhone';
import showPeerPopup, {PopupPeerHandle} from '@components/popups/peer';
import showWebAppAlert from '@components/popups/webAppAlert';
import {showPickUser3Popup} from '@components/popups/pickUser';
import selectRequestPeers from '@components/popups/requestPeer';
import TelegramWebView from '@components/telegramWebView';
import wrapAttachBotIcon from '@components/wrappers/attachBotIcon';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import classNames from '@helpers/string/classNames';
import {render} from 'solid-js/web';
import {attachClassName} from '@helpers/solid/classname';
import showWebAppEmojiStatusAccessPopup from '@components/popups/webAppEmojiStatusAccess';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import {getServerTime} from '@stores/serverTime';
import {MyDocument} from '@appManagers/appDocsManager';
import showWebAppAccessPopup from '@components/popups/webAppLocationAccess';
import createWebAppMediaAccess from '@components/webAppMediaAccess';
import Button from '@components/button';
import {IS_SAFARI} from '@environment/userAgent';
import {Transition} from '@vendor/solid-transition-group';
import {PreloaderTsx} from '@components/putPreloader';
import ButtonIcon from '@components/buttonIcon';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import type {RequestWebViewOptions} from '@appManagers/appAttachMenuBotsManager';
import {createSvgFromBytes} from '@helpers/bytes/getPathFromBytes';
import clamp from '@helpers/number/clamp';
import showWebAppPreparedMessagePopup from '@components/popups/webAppPreparedMessage';
import appDownloadManager from '@lib/appDownloadManager';
import IS_WEB_APP_BROWSER_SUPPORTED from '@environment/webAppBrowserSupport';
import {wrapAdaptiveCustomEmoji} from '@components/wrappers/customEmojiSimple';
import createMiddleware from '@helpers/solid/createMiddleware';
import {openBotPrivacyPolicy} from '@helpers/getBotPrivacyPolicy';
import canReportBot from '@appManagers/utils/bots/canReportBot';
import {showPeerReport} from '@components/popups/reportAd';
import getWebViewTgLink from '@helpers/getWebViewTgLink';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {addSameOriginForForeignPage} from '@lib/richTextProcessor/matchUrlProtocol';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {fileNameFromUserString} from '@helpers/string/bidiControls';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {cancelFullScreen, getFullScreenElement} from '@helpers/dom/fullScreen';
import playHapticFeedback from '@helpers/playHapticFeedback';
import isPressedInFrame from '@helpers/dom/isPressedInFrame';
import isWhitelistedBot from '@appManagers/utils/bots/isWhitelistedBot';
import {useAppConfig} from '@stores/appState';

const SANDBOX_ATTRIBUTES = [
  'allow-scripts',
  'allow-popups',
  'allow-forms',
  'allow-modals',
  'allow-storage-access-by-user-activation',
  'allow-pointer-lock'
].join(' ');

export const DEVICEMOTION_TIMEOUT = 500;

const MOTION_REFRESH_RATE = 1000;
type MotionSensorName = 'gyroscope' | 'accelerometer';
type MotionReading = TelegramWebViewSendEventMap['gyroscope_changed'];
const sensorPeriod = (refreshRate: number) => clamp(refreshRate, 20, 1000);
const idleMotionSensor = () => ({freqMs: -1, lastEvent: 0, pending: false});

// * a Mini App's calls of its bot's methods past this many unanswered wait in the tab:
// * at once they would all go to the worker every tab and account shares
const MAX_CUSTOM_METHODS_IN_FLIGHT = 128;

/**
 * A custom emoji a mini app names is a document id, a string of digits (tdesktop reads it as a string, telegram-tt
 * takes only a string). Anything else names no emoji: an object is taken for a document as it is, and a list of two
 * numbers is written to the wire as a long, so what is drawn and what is sent would part
 */
const isCustomEmojiId = (id: unknown): id is DocId => typeof(id) === 'string' && /^\d{1,20}$/.test(id);

// Enforce the Bot API popup limits here too because a Mini App can post the event directly, bypassing its library.
const POPUP_TITLE_MAX_LENGTH = 64;
const POPUP_MESSAGE_MAX_LENGTH = 256;
const POPUP_BUTTON_TEXT_MAX_LENGTH = 64;
const POPUP_MAX_BUTTONS = 3;

function isPopupWithinLimits({title, message, buttons}: TelegramWebViewEventMap['web_app_open_popup']) {
  const isShort = (text: unknown, length: number) => typeof(text) === 'string' && text.length <= length;
  return (title === undefined || isShort(title, POPUP_TITLE_MAX_LENGTH)) &&
    isShort(message, POPUP_MESSAGE_MAX_LENGTH) &&
    Array.isArray(buttons) && buttons.length <= POPUP_MAX_BUTTONS &&
    buttons.every((button) => button?.text === undefined || isShort(button.text, POPUP_BUTTON_TEXT_MAX_LENGTH));
}

export type WebAppLaunchOptions = {
  webViewResultUrl: WebApp['webViewResultUrl'],
  webViewOptions: WebApp['webViewOptions'],
  attachMenuBot?: AttachMenuBot,
  cacheKey?: string,
  onClose?: () => void,
  onClosing?: () => void,
  onAgeVerified?: () => void,
  joinChat?: {
    queryIds: Long[]
  }
};

export function getWebAppCacheKey(options: Partial<RequestWebViewOptions>, joinChatQueryId?: Long) {
  const parts: (string | number | undefined)[] = [options.botId, options.startParam || undefined, options.url || undefined];
  if(options.fromBotMenu || options.fromSideMenu || options.main) {
    parts.push('main');
  } else if(options.isSimpleWebView) {
    // * a reply keyboard button's app sends its data as that button's press (web_app_data_send), an inline result's
    // * does not: asked for by the other, it is another app (tdesktop keys them by their source)
    parts.push(options.fromSwitchWebView ? 'switch' : 'button');
  } else if(!options.app && joinChatQueryId === undefined) {
    // * an attach-menu or keyboard app answers into the chat (and topic) it was asked in: requestWebView's peer
    // * and query_id. Asked from another chat it is another app, or its answer would go to the first chat - tdesktop
    // * keys them by thread too
    parts.push('peer', options.peerId, options.threadId);
  }

  if(options.app) {
    parts.push('app', options.app.id);
  }

  if(joinChatQueryId !== undefined) {
    parts.push('join', joinChatQueryId);
  }

  return JSON.stringify(parts); // * a url holds '-' too: joined, it could pass for another key
}

const SECONDARY_BUTTON_POSITIONS = new Set<TelegramWebViewEventMap['web_app_setup_secondary_button']['position']>(['left', 'right', 'top', 'bottom']);

const CONVERSATION_TYPES: Set<ChatType> = new Set([ChatType.Chat, ChatType.Discussion, ChatType.Saved]);

export default class WebApp {
  private telegramWebView: TelegramWebView;
  private webViewResultUrl: WebViewResult.webViewResultUrl;
  private webViewOptions: RequestWebViewOptions;
  private attachMenuBot: AttachMenuBot;
  private botInfo: BotInfo.botInfo | undefined;
  private isCloseConfirmationNeeded: boolean;
  private closeConfirmation: PopupPeerHandle;
  private lastHeaderColor: TelegramWebViewEventMap['web_app_set_header_color'];
  private showSettingsButton: boolean;
  private readyResult: TelegramWebViewEventMap['iframe_ready'] | undefined;
  private reloadTimeout: number | undefined;
  private isDataSent: boolean;
  private iconElement: HTMLElement | SVGElement | undefined;
  private frameLabel: string;
  private listenerSetter: ListenerSetter;
  private destroyed: boolean;
  private joinChat: WebAppLaunchOptions['joinChat'];
  private joinChatDecisionHandled: boolean;
  private invoicesAsked: WeakSet<Promise<unknown>>;
  private _mediaAccess: ReturnType<typeof createWebAppMediaAccess>;
  private webViewMounted: boolean;
  private mediaReloadPanel: HTMLElement | undefined;

  public header: HTMLElement;
  public title: HTMLElement;
  public body: HTMLElement;

  public footer: HTMLElement;
  private setMainButtonState: (state: TelegramWebViewEventMap['web_app_setup_main_button']) => void;
  private setSecondaryButtonState: (state: TelegramWebViewEventMap['web_app_setup_secondary_button']) => void;
  private footerCleanup: () => void;

  private fullscreenButtons: HTMLElement;
  private fullscreenBackButton: HTMLElement;

  private forceHide: (byApp?: boolean) => void;
  private onBackStatus: (visible: boolean) => void;
  private onAgeVerified?: () => void;
  private isInForeground?: () => boolean;
  private collapse?: () => void;

  private managers: AppManagers;

  public cacheKey: string;

  constructor(options: WebAppLaunchOptions & {
    header: WebApp['header'],
    title: WebApp['title'],
    body: WebApp['body'],
    forceHide: WebApp['forceHide'],
    onBackStatus: WebApp['onBackStatus'],
    isInForeground?: WebApp['isInForeground'],
    collapse?: WebApp['collapse']
  }) {
    safeAssign(this, options);

    this.listenerSetter = new ListenerSetter();
    this.managers = bindManagersToSession(rootScope.managers);

    this.title.classList.add('web-app-title');
    this.header.classList.add('web-app-header');
    this.body.classList.add('web-app-body');

    this.footer = document.createElement('div');
    this.body.append(this.footer);
    this.footerCleanup = render(() => this._constructFooter(), this.footer);

    this.fullscreenButtons = document.createElement('div');
    this.fullscreenButtons.classList.add('web-app-fullscreen-buttons');
    this.body.append(this.fullscreenButtons);

    this.fullscreenBackButton = ButtonIcon('left web-app-fullscreen-back hide', {ariaLabel: 'AccDescr.Back'});
    const fullscreenCloseButton = ButtonIcon('close web-app-fullscreen-close', {ariaLabel: 'Close'});
    const fullscreenMoreButton = ButtonMenuToggle({
      listenerSetter: this.listenerSetter,
      buttons: this.getMenuButtons(),
      direction: 'bottom-left'
    });
    this.fullscreenButtons.append(this.fullscreenBackButton, fullscreenMoreButton, fullscreenCloseButton);

    attachClickEvent(this.fullscreenBackButton, () => this.onBackClick(), {listenerSetter: this.listenerSetter});
    attachClickEvent(fullscreenCloseButton, () => {
      document.exitFullscreen();
      this.forceHide();
    }, {listenerSetter: this.listenerSetter});

    this.listenerSetter.add(rootScope)('theme_changed', () => {
      this.setHeaderColor();
      this.sendTheme();
    });
    this.listenerSetter.add(rootScope)('attach_menu_bot', (attachMenuBot) => {
      if(this.webViewOptions.botId === attachMenuBot.bot_id) {
        this.attachMenuBot = attachMenuBot;
      }
    });

    if(!this.joinChat && this.webViewResultUrl._ === 'webViewResultUrl') {
      const queryId = this.webViewResultUrl.query_id;
      this.listenerSetter.add(rootScope)('web_view_result_sent', (_queryId) => {
        if(queryId === _queryId) {
          this.forceHide(true);
        }
      });
    }

    if(this.joinChat) {
      this.listenerSetter.add(rootScope)('join_chat_webview_decision', this.onJoinChatWebViewDecision);
    }

    this.listenerSetter.add(rootScope)('bot_frame_access', ({botId, access}) => {
      if(botId === this.webViewOptions.botId) {
        this.mediaAccess.onAccessChanged(access);
      }
    });
  }

  private get mediaAccess() {
    return this._mediaAccess ??= createWebAppMediaAccess({
      botId: this.webViewOptions.botId,
      managers: this.managers,
      sendEvent: (name, data) => this.telegramWebView?.dispatchWebViewEvent(name, data),
      onAllowChanged: () => {
        if(this.telegramWebView) this.telegramWebView.iframe.allow = this.getAllowAttribute();
      },
      // * a frame not mounted yet loads with the `allow` already changed
      restart: () => this.webViewMounted && this.restartWebView(),
      onReloadRequired: (required) => this.toggleMediaReloadPanel(required)
    });
  }

  private getAllowAttribute() {
    return [
      'accelerometer; gyroscope; magnetometer; device-orientation; clipboard-write;',
      ...this.mediaAccess.getAllowFeatures()
    ].join(' ');
  }

  // a new frame, whatever the app says of reloading itself
  private restartWebView() {
    const oldWebView = this.telegramWebView;
    const telegramWebView = this.createWebView();
    oldWebView.iframe.replaceWith(telegramWebView.iframe);
    oldWebView.destroy();
    // * the new page has not asked for Back: pressing it would do nothing, and on a phone nothing else closes the app in full screen
    this.setupBackButton({is_visible: false});
    telegramWebView.onMount();
  }

  private reloadWebView() {
    if(!this.readyResult?.reload_supported) {
      this.restartWebView();
      return;
    }

    this.reloadTimeout = window.setTimeout(() => {
      this.reloadTimeout = undefined;
      this.restartWebView();
    }, 300);

    this.telegramWebView.dispatchWebViewEvent('reload_iframe', undefined);
  }

  // the camera or the microphone allowed reach the app once it reloads (Telegram Web A)
  private toggleMediaReloadPanel(visible: boolean) {
    if(!visible) {
      this.mediaReloadPanel?.remove();
      this.mediaReloadPanel = undefined;
      return;
    }

    if(this.mediaReloadPanel) {
      return;
    }

    const line = this.mediaReloadPanel = document.createElement('div');
    line.classList.add('web-app-media-reload');
    const panel = document.createElement('div');
    panel.classList.add('web-app-media-reload-panel');
    line.append(panel);

    // tab stops only with the a11y layer, which is what activates them from the keyboard
    const close = ButtonIcon('close', {asDiv: !Modes.a11y});
    attachClickEvent(close, () => this.toggleMediaReloadPanel(false), {listenerSetter: this.listenerSetter});

    const text = i18n('BotMediaAccess.ReloadText');
    text.classList.add('web-app-media-reload-text');

    const reload = Button('btn-primary btn-color-primary web-app-media-reload-button', {text: 'BotMediaAccess.Reload', asDiv: !Modes.a11y});
    attachClickEvent(reload, () => this.reloadWebView(), {listenerSetter: this.listenerSetter});

    panel.append(close, text, reload);
    this.body.prepend(line);
  }

  private onJoinChatWebViewDecision = (update: Update.updateJoinChatWebViewDecision) => {
    if(!this.joinChat?.queryIds.some((queryId) => String(queryId) === String(update.query_id))) {
      return;
    }

    if(this.joinChatDecisionHandled) {
      return;
    }

    if(update.result._ === 'joinChatBotResultWebView') {
      this.loadExternal(update.result.url);
      return;
    }

    this.joinChatDecisionHandled = true;
    this.forceHide(true);
  };

  // the origin the bot asked the mini app to stay on, when it asked at all — the bridge is bound to
  // it, so a document that replaces the mini app after a navigation away can neither reach the
  // handlers nor receive the answers meant for the mini app
  private getSameOrigin() {
    const webViewResultUrl = this.webViewResultUrl;
    if(!webViewResultUrl?.pFlags?.same_origin) {
      return;
    }

    return new URL(webViewResultUrl.url).origin;
  }

  // the url is applied even before the web view exists — `createWebView` reads `webViewResultUrl.url`,
  // so a decision arriving while `init` is still awaiting is not lost
  private loadExternal(url: string) {
    this.webViewResultUrl.url = url;
    this.readyResult = undefined;
    this.telegramWebView?.setOrigin(this.getSameOrigin() ?? '');

    const iframe = this.telegramWebView?.iframe;
    if(!iframe) {
      return;
    }

    this.hideWebViewContent();
    iframe.addEventListener('load', this.showWebViewContent, {once: true});
    iframe.setAttribute('sandbox', addSameOriginForForeignPage(SANDBOX_ATTRIBUTES, url));
    iframe.src = this.getWebViewUrl(url);
  }

  private hideWebViewContent() {
    const iframe = this.telegramWebView?.iframe;
    if(!iframe) {
      return;
    }

    iframe.style.opacity = '0';
    iframe.classList.add('disable-hover');
  }

  private showWebViewContent = () => {
    if(this.iconElement) {
      this.iconElement.style.opacity = '0';
    }

    const iframe = this.telegramWebView?.iframe;
    if(!iframe) {
      return;
    }

    iframe.style.opacity = '1';
    iframe.classList.remove('disable-hover');
  };

  private getWebViewUrl(url: string) {
    return url.replace('tgWebAppVersion=8.0', 'tgWebAppVersion=9.0');
  }

  protected _constructFooter() {
    const [mainButtonState, setMainButtonState] = createSignal<TelegramWebViewEventMap['web_app_setup_main_button']>({
      is_visible: false,
      is_active: false,
      is_progress_visible: false,
      color: 'primary',
      text: '',
      text_color: '#ffffff',
      has_shine_effect: false,
      icon_custom_emoji_id: undefined
    });
    let mainButtonRef!: HTMLElement;
    const [secondaryButtonState, setSecondaryButtonState] = createSignal<TelegramWebViewEventMap['web_app_setup_secondary_button']>({
      is_visible: false,
      is_active: false,
      is_progress_visible: false,
      color: 'primary',
      text: '',
      text_color: '#ffffff',
      position: 'left',
      has_shine_effect: false,
      icon_custom_emoji_id: undefined
    });
    let secondaryButtonRef!: HTMLElement;

    this.setMainButtonState = (state) => {
      setMainButtonState(state)
      if(state.color) themeController.applyAppColor({
        name: 'primary-color',
        element: mainButtonRef,
        hex: state.color,
        darkenAlpha: 0.04
      });
      mainButtonRef.style.setProperty('--text-color', state.text_color);
    };
    this.setSecondaryButtonState = (state) => {
      setSecondaryButtonState(state)
      if(state.color) themeController.applyAppColor({
        name: 'primary-color',
        element: secondaryButtonRef,
        hex: state.color,
        darkenAlpha: 0.04
      });
      secondaryButtonRef.style.setProperty('--text-color', state.text_color);
    };

    attachClassName(this.footer, () => classNames(
      'web-app-footer',
      (mainButtonState().is_visible || secondaryButtonState().is_visible) && 'is-visible',
      (mainButtonState().is_visible && secondaryButtonState().is_visible) && `has-two-buttons position-${secondaryButtonState().position}`
    ));

    const ButtonContent = (props: {
      state: Accessor<TelegramWebViewEventMap['web_app_setup_main_button'] | TelegramWebViewEventMap['web_app_setup_secondary_button']>
    }) => {
      return (
        <Transition name="fade" mode="outin">
          <span class="web-app-button-content text-overflow-no-wrap">
            <Show
              when={!props.state().is_progress_visible}
              fallback={<PreloaderTsx />}
            >
              <Show when={isCustomEmojiId(props.state().icon_custom_emoji_id) && props.state().icon_custom_emoji_id}>
                {(docId) => wrapAdaptiveCustomEmoji({
                  docId: docId(),
                  size: 20,
                  wrapOptions: {
                    middleware: createMiddleware().get(),
                    textColor: props.state().text_color
                  }
                }).container}
              </Show>
              <EmojiTextTsx text={props.state().text} />
            </Show>
          </span>
        </Transition>
      );
    };

    return (
      <>
        <ButtonTsx
          ref={secondaryButtonRef}
          class={classNames(
            'btn-primary',
            'btn-color-primary',
            'web-app-button',
            'web-app-button-secondary',
            secondaryButtonState().is_visible && 'is-visible',
            secondaryButtonState().is_active && 'is-active',
            secondaryButtonState().has_shine_effect && 'shimmer'
          )}
          disabled={!secondaryButtonState().is_active || (Modes.a11y && !secondaryButtonState().is_visible)}
          aria-hidden={!secondaryButtonState().is_visible}
          onClick={() => this.telegramWebView.dispatchWebViewEvent('secondary_button_pressed', undefined)}
        >
          <ButtonContent state={secondaryButtonState} />
        </ButtonTsx>
        <ButtonTsx
          ref={mainButtonRef}
          class={classNames(
            'btn-primary',
            'web-app-button',
            'btn-color-primary',
            mainButtonState().is_visible && 'is-visible',
            mainButtonState().has_shine_effect && 'shimmer'
          )}
          disabled={!mainButtonState().is_active || (Modes.a11y && !mainButtonState().is_visible)}
          aria-hidden={!mainButtonState().is_visible}
          onClick={() => this.telegramWebView.dispatchWebViewEvent('main_button_pressed', undefined)}
        >
          <ButtonContent state={mainButtonState} />
        </ButtonTsx>
      </>
    );
  }

  public onBackClick = (): false | void => {
    this.telegramWebView.dispatchWebViewEvent('back_button_pressed', undefined);
    return false;
  };

  public isConfirmationNeededOnClose = () => {
    if(!this.isCloseConfirmationNeeded) {
      return;
    }

    return confirmationPopup({
      descriptionLangKey: 'BotWebViewChangesMayNotBeSaved',
      button: {
        isDanger: true,
        langKey: 'BotWebViewCloseAnyway'
      },
      onPopup: (popup) => this.closeConfirmation = popup
    });
  };

  public getMenuButtons(): ButtonMenuItemOptionsVerifiable[] {
    const botId = this.webViewOptions.botId;
    const botPeerId = botId.toPeerId();

    return [{
      icon: 'settings',
      text: 'BotSettings',
      onClick: () => {
        this.telegramWebView.dispatchWebViewEvent('settings_button_pressed', undefined);
      },
      verify: () => this.showSettingsButton
    }, {
      icon: 'bots',
      text: 'BotWebViewOpenBot',
      onClick: () => {
        this.forceHide();
        hotReloadGuard.appImManager.setInnerPeer({peerId: botPeerId});
      },
      verify: () => this.webViewOptions.peerId !== botPeerId || hotReloadGuard.appImManager.chat?.peerId !== botPeerId
    }, {
      icon: 'rotate_left',
      text: 'BotWebViewReloadPage',
      onClick: () => this.reloadWebView(),
      verify: () => true
    }, {
      icon: 'info',
      text: 'TermsOfUse',
      onClick: () => {
        safeWindowOpen(I18n.format('WebAppDisclaimerUrl', true));
      },
      verify: () => true
    }, {
      icon: 'privacypolicy',
      text: 'BotPrivacyPolicy',
      onClick: () => {
        if(!this.botInfo) return;
        openBotPrivacyPolicy(this.botInfo, () => {
          this.forceHide();
          hotReloadGuard.appImManager.setInnerPeer({peerId: botPeerId});
          this.managers.appMessagesManager.sendText({peerId: botPeerId, text: '/privacy'});
        });
      },
      verify: async() => !!(await this.getBotInfo())
    }, {
      icon: 'flag',
      text: 'ReportChat',
      onClick: () => {
        showPeerReport(botPeerId);
      },
      verify: async() => canReportBot(botPeerId, await this.managers.appUsersManager.getUser(botId))
    },
    {
      icon: 'delete',
      className: 'danger',
      text: 'BotWebViewDeleteBot',
      onClick: () => {
        hotReloadGuard.appImManager.toggleBotInAttachMenu(botId, false).then(async(attachMenuBot) => {
          this.attachMenuBot = attachMenuBot;
          this.forceHide();
        });
      },
      verify: () => this.attachMenuBot && !this.attachMenuBot.pFlags.inactive,
      separator: true
    }];
  }

  private async getBotInfo() {
    if(!this.botInfo) {
      const {bot_info} = await this.managers.appProfileManager.getProfile(this.webViewOptions.botId);
      this.botInfo = bot_info;
    }

    return this.botInfo;
  }

  protected getThemeParams() {
    return themeController.getThemeParamsForWebView();
  }

  protected sendTheme = () => {
    this.telegramWebView.dispatchWebViewEvent('theme_changed', {
      theme_params: this.getThemeParams()
    });
  };
  protected sendSafeArea() {
    this.telegramWebView.dispatchWebViewEvent('safe_area_changed', {top: 0, left: 0, right: 0, bottom: 0});
  }
  protected sendContentSafeArea() {
    this.telegramWebView.dispatchWebViewEvent('content_safe_area_changed', {
      top: document.fullscreenElement === this.body ? 56 : 0,
      left: 0,
      right: 0,
      bottom: 0
    });
  }

  protected setHeaderColor = (color: WebApp['lastHeaderColor'] = this.lastHeaderColor) => {
    if(!color) {
      return;
    }

    this.lastHeaderColor = color;

    let backgroundColor: string | undefined;
    const hex = color.color;
    if(hex) {
      const rgb = hexToRgb(hex);
      const luminance = calculateLuminance(rgb);
      const textColor = getTextColor(luminance);
      const textOpacity = calculateOpacity(luminance, 2.5);
      const textRgbColor = rgbaToRgb([...textColor, textOpacity], rgb);
      backgroundColor = hex;
      const primaryTextColor = `rgb(${textColor.join(',')})`;
      this.title.style.color = primaryTextColor;
      this.header.style.setProperty('--primary-text-color', primaryTextColor);
      this.header.style.setProperty('--secondary-text-color', `rgb(${textRgbColor.join(', ')})`);
      this.header.style.setProperty('--light-secondary-text-color', `rgba(${textColor.join(', ')}, ${0.08})`);
      this.header.style.setProperty('--border-color', `rgba(${textColor.join(', ')}, ${0.08})`);
    } else {
      backgroundColor = color.color_key && this.getThemeParams()[color.color_key];
      this.title.style.color = '';
      this.header.style.removeProperty('--primary-text-color');
      this.header.style.removeProperty('--secondary-text-color');
      this.header.style.removeProperty('--light-secondary-text-color');
      this.header.style.removeProperty('--border-color');
    }

    if(backgroundColor) {
      this.header.style.backgroundColor = backgroundColor;
    }
  };

  protected setBodyColor = (color: string) => {
    this.body.style.backgroundColor = color;
  };

  protected switchInlineQuery = async({
    query,
    chat_types
  }: TelegramWebViewEventMap['web_app_switch_inline_query']) => {
    if(!this.isOnScreen()) {
      return;
    }

    const managers = bindManagersToSession(this.managers);
    const user = await managers.appUsersManager.getUser(this.webViewOptions.botId);
    if(user.bot_inline_placeholder === undefined || this.destroyed || !this.isOnScreen()) {
      return;
    }

    this.forceHide(true);

    const {appImManager} = hotReloadGuard;
    let peerId: PeerId, threadId: number | undefined, canSend = true;
    if(chat_types?.length) {
      peerId = await showPickUser3Popup(chat_types, ['send_inline']);
      const {chat} = appImManager;
      threadId = peerId === chat?.peerId ? chat.threadId : undefined;
    } else {
      ({peerId, threadId} = this.webViewOptions);
      if(!peerId || this.joinChat) {
        return;
      }
      peerId = await managers.appPeersManager.getPeerMigratedTo(peerId) || peerId;
      canSend = await managers.appMessagesManager.canSendToPeer(peerId, threadId, 'send_inline');
    }
    if(isSessionLeaving(getManagersSession(managers))) {
      return;
    }

    if(!canSend) {
      toastNew({langPackKey: 'GlobalAttachInlineRestricted'});
      return;
    }
    const {chat} = appImManager;
    const isInSight = chat?.peerId === peerId && chat.threadId === threadId && CONVERSATION_TYPES.has(chat.type) &&
      appImManager.isChatColumnShown() && !document.body.classList.contains(LEFT_COLUMN_ACTIVE_CLASSNAME);
    if(!isInSight) {
      await appImManager.setInnerPeer({peerId, threadId});
      if(isSessionLeaving(getManagersSession(managers))) {
        return;
      }
    }

    managers.appInlineBotsManager.switchInlineQuery(
      peerId,
      threadId,
      this.webViewOptions.botId,
      query
    );
  };

  protected setupBackButton = ({
    is_visible
  }: TelegramWebViewEventMap['web_app_setup_back_button']) => {
    this.fullscreenBackButton.classList.toggle('hide', !is_visible);
    this.onBackStatus(!!is_visible);
  };

  protected setupSettingsButton = ({
    is_visible
  }: TelegramWebViewEventMap['web_app_setup_settings_button']) => {
    this.showSettingsButton = is_visible;
  };

  protected openPopup = async(popup: TelegramWebViewEventMap['web_app_open_popup']) => {
    if(!isPopupWithinLimits(popup)) {
      return;
    }

    const closed = await showWebAppAlert({
      ...popup,
      botPeerId: this.getPeerId(),
      isGone: () => this.destroyed || isSessionLeaving(getManagersSession(this.managers))
    });

    if(closed) {
      this.telegramWebView.dispatchWebViewEvent('popup_closed', {
        ...(closed.buttonId !== undefined ? {button_id: closed.buttonId} : {})
      });
    }
  };

  public destroy() {
    if(this.destroyed) {
      return;
    }

    this.destroyed = true;
    this.closeConfirmation?.hide();
    this.telegramWebView?.destroy();
    this.listenerSetter.removeAll();
    this._mediaAccess?.destroy();
    clearTimeout(this.reloadTimeout);
    Object.values(this.motionSensors).forEach(({timeoutId}) => clearTimeout(timeoutId));
    clearTimeout(this._deviceOrientationTimeoutId ?? undefined);
    // * removed as they were added, in the capture phase: a listener removed without it stays
    window.removeEventListener('devicemotion', this.handleDeviceMotion, true);
    window.removeEventListener('deviceorientation', this.handleDeviceOrientation, true);
    window.removeEventListener('deviceorientationabsolute', this.handleDeviceOrientation, true);
    this.footerCleanup?.();
  }

  protected debouncePopupMethod<T extends AnyFunction, K extends keyof TelegramWebViewSendEventMap>(
    callback: T,
    resultType: K,
    refusal: TelegramWebViewSendEventMap[K] | ((...args: Parameters<T>) => TelegramWebViewSendEventMap[K])
  ) {
    let isOpen = false, debouncing = false;
    return (async(...args: Parameters<T>) => {
      if(isOpen) {
        return;
      }

      const refuse = () => {
        this.telegramWebView.dispatchWebViewEvent(resultType, typeof refusal === 'function' ? refusal(...args) : refusal);
      };

      // * a question of an app out of sight would come up over what the user is doing instead (Telegram Web A)
      if(!this.isOnScreen()) {
        refuse();
        return;
      }

      const {lastDispatchedWebViewEvent} = this.telegramWebView;
      if(!debouncing && lastDispatchedWebViewEvent?.type === resultType && lastDispatchedWebViewEvent.count >= 3) {
        debouncing = true;
        setTimeout(() => {
          if(this.telegramWebView.lastDispatchedWebViewEvent === lastDispatchedWebViewEvent) {
            this.telegramWebView.lastDispatchedWebViewEvent.count = 0;
          }
          debouncing = false;
        }, 3000);
      }

      if(debouncing) {
        refuse();
        return;
      }

      isOpen = true;
      try {
        await callback(...args);
      } finally {
        isOpen = false;
      }
    }) as T;
  }

  protected handleReadClipboard = async({req_id}: TelegramWebViewEventMap['web_app_read_text_from_clipboard']) => {
    const result: TelegramWebViewSendEventMap['clipboard_text_received'] = {
      req_id
    };

    // the browser's permission is the whole site's: without a press just made the app would read whatever is copied later
    const {iframe} = this.telegramWebView;
    // * the chat beside the app is in the same window: a press there is not the app's
    const isPressed = isPressedInFrame(iframe) && this.body.contains(this.body.ownerDocument.activeElement);
    const isTrusted = this.attachMenuBot && !this.attachMenuBot.pFlags.inactive ||
      isWhitelistedBot(this.getPeerId().toUserId(), useAppConfig());
    if(this.isOnScreen() && isPressed && isTrusted) try {
      // * the browser asks for its own permission here, for as long as it has not been given
      // * and lets only the window in focus read
      result.data = await (iframe?.ownerDocument.defaultView ?? window).navigator.clipboard.readText();
    } catch(error) {
      console.error('clipboard read error', error);
    }

    this.telegramWebView.dispatchWebViewEvent('clipboard_text_received', result);
  };

  protected handleHapticFeedback = (data: TelegramWebViewEventMap['web_app_trigger_haptic_feedback']) => {
    switch(data.type) {
      case 'impact':
        return playHapticFeedback('impact', data.impact_style);
      case 'notification':
        return playHapticFeedback('notification', data.notification_type);
      case 'selection_change':
        return playHapticFeedback('selection');
    }
  };

  protected handleSetEmojiStatus = this.debouncePopupMethod(async(data) => {
    const {telegramWebView, webViewOptions} = this;
    const managers = bindManagersToSession(this.managers);
    const doc = isCustomEmojiId(data.custom_emoji_id) ?
      await managers.appEmojiManager.getCustomEmojiDocument(data.custom_emoji_id) :
      undefined;
    if(!doc) {
      telegramWebView.dispatchWebViewEvent('emoji_status_failed', {error: 'SUGGESTED_EMOJI_INVALID'});
      return;
    }

    // * the period the popup names is the one sent: whole seconds (tdesktop rounds them), none below zero (its
    // * DURATION_INVALID), and none past the last date the request's int can hold, which would wrap to another date
    const asked = data.duration ?? 0;
    if(typeof(asked) !== 'number' || !(asked >= 0) || asked > 0x7FFFFFFF - getServerTime()) {
      telegramWebView.dispatchWebViewEvent('emoji_status_failed', {error: 'DURATION_INVALID'});
      return;
    }

    if(!this.isOnScreen()) {
      telegramWebView.dispatchWebViewEvent('emoji_status_failed', {error: 'USER_DECLINED'});
      return;
    }

    const duration = Math.round(asked);

    showWebAppEmojiStatusAccessPopup({
      botId: webViewOptions.botId.toPeerId(),
      sticker: doc,
      period: duration,
      onFinish: async(result) => {
        if(result) {
          if(!(await managers.rootScope.getPremium())) {
            hotReloadGuard.showPremiumPopup({feature: 'emoji_status'});
            telegramWebView.dispatchWebViewEvent('emoji_status_failed', {error: 'SERVER_ERROR'});
            return;
          }

          try {
            await managers.appUsersManager.updateEmojiStatus({
              _: 'emojiStatus',
              document_id: doc.id,
              until: duration ? getServerTime() + duration : undefined
            });
            toastNew({langPackKey: 'SetAsEmojiStatusInfo'});
            telegramWebView.dispatchWebViewEvent('emoji_status_set', undefined);
          } catch(err) {
            console.log(err);
            toastNew({langPackKey: 'Error.AnError'});
            telegramWebView.dispatchWebViewEvent('emoji_status_failed', {error: 'SERVER_ERROR'});
          }
        } else {
          telegramWebView.dispatchWebViewEvent('emoji_status_failed', {error: 'USER_DECLINED'});
        }
      }
    });
  }, 'emoji_status_failed', {error: 'USER_DECLINED'});

  protected handleEmojiStatusAccess = this.debouncePopupMethod(async() => {
    const {telegramWebView, webViewOptions} = this;
    const managers = bindManagersToSession(this.managers);
    const peer = await managers.appProfileManager.getCachedFullUser(this.webViewOptions.botId);
    if(peer.pFlags.bot_can_manage_emoji_status) {
      telegramWebView.dispatchWebViewEvent('emoji_status_access_requested', {status: 'allowed'});
      return;
    }

    const defaultEmojis = await managers.appStickersManager.getLocalStickerSet('inputStickerSetEmojiDefaultStatuses');
    if(!this.isOnScreen()) {
      telegramWebView.dispatchWebViewEvent('emoji_status_access_requested', {status: 'cancelled'});
      return;
    }

    showWebAppEmojiStatusAccessPopup({
      botId: webViewOptions.botId.toPeerId(),
      defaultStatusEmojis: (defaultEmojis?.documents ?? []) as MyDocument[],
      onFinish: async(result) => {
        if(result) {
          if(!(await managers.rootScope.getPremium())) {
            hotReloadGuard.showPremiumPopup({feature: 'emoji_status'});
            telegramWebView.dispatchWebViewEvent('emoji_status_access_requested', {status: 'cancelled'});
            return;
          }

          try {
            await managers.appBotsManager.toggleEmojiStatusPermission(this.webViewOptions.botId, true);
          } catch(err) {
            console.error(err);
            toastNew({langPackKey: 'Error.AnError'});
            telegramWebView.dispatchWebViewEvent('emoji_status_access_requested', {status: 'cancelled'});
            return;
          }

          telegramWebView.dispatchWebViewEvent('emoji_status_access_requested', {status: 'allowed'});
        } else {
          telegramWebView.dispatchWebViewEvent('emoji_status_access_requested', {status: 'cancelled'});
        }
      }
    });
  }, 'emoji_status_access_requested', {status: 'cancelled'});

  // an app behind another one takes the user nowhere (giveWay would put away the one in front)
  protected openBotPermissions() {
    if(!this.isOnScreen()) return;
    this.giveWay();
    hotReloadGuard.appImManager.setInnerPeer({peerId: this.webViewOptions.botId.toPeerId()});
    hotReloadGuard.appSidebarRight.toggleSidebar(true);
  }

  protected handleCheckLocation = async() => {
    const managers = bindManagersToSession(this.managers);
    const {telegramWebView} = this;
    const browserPermission = await navigator.permissions.query({name: 'geolocation'});
    if(browserPermission.state === 'denied') {
      telegramWebView.dispatchWebViewEvent('location_checked', {available: false});
      return;
    }

    const botPermission = await managers.appBotsManager.readBotInternalStorage(this.webViewOptions.botId, 'locationPermission');

    telegramWebView.dispatchWebViewEvent('location_checked', {
      available: true,
      access_requested: botPermission != null,
      access_granted: botPermission === 'true'
    });
  }

  protected _requestLocationPopup = false;
  protected handleRequestLocation = async() => {
    const botPermission = await this.managers.appBotsManager.readBotInternalStorage(this.webViewOptions.botId, 'locationPermission');

    const sendLocation = () => {
      const {telegramWebView} = this;
      navigator.geolocation.getCurrentPosition((pos) => {
        // * the access was taken back meanwhile, and the app restarted without it
        if(telegramWebView !== this.telegramWebView) return;
        telegramWebView.dispatchWebViewEvent('location_requested', {
          available: true,
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          altitude: pos.coords.altitude,
          course: pos.coords.heading,
          speed: pos.coords.speed,
          horizontal_accuracy: pos.coords.accuracy,
          vertical_accuracy: pos.coords.altitudeAccuracy,
          course_accuracy: null,
          speed_accuracy: null
        });
      }, (err) => {
        console.error(err);
        telegramWebView.dispatchWebViewEvent('location_requested', {available: false});
      });
    }

    if(!botPermission) {
      if(this._requestLocationPopup) return;
      if(!this.isOnScreen()) {
        this.telegramWebView.dispatchWebViewEvent('location_requested', {available: false});
        return;
      }

      this._requestLocationPopup = true;
      showWebAppAccessPopup({
        botId: this.webViewOptions.botId.toPeerId(),
        onFinish: async(result) => {
          this._requestLocationPopup = false;
          try {
            await this.managers.appBotsManager.setBotFrameAccess(this.webViewOptions.botId, {geolocation: result});
          } catch(err) {
            if((err as ApiError)?.type === 'MIDDLEWARE') return;
          }

          if(result) {
            sendLocation();
          } else {
            this.telegramWebView.dispatchWebViewEvent('location_requested', {available: false});
          }
        }
      });
      return;
    }

    if(botPermission === 'true') {
      sendLocation();
    } else {
      this.telegramWebView.dispatchWebViewEvent('location_requested', {available: false});
    }
  }

  // * the motion sensors a mini app reads (devicemotion), each on its own: pending from its start until its first whole
  // * reading, which says it started. A sample may come before every sensor has given one (Firefox), and a device
  // * without the sensor gives none (DeviceMotionEvent's rotationRate / acceleration are null). One with no whole
  // * reading in time is told it failed (UNSUPPORTED) and is still read: a hidden tab gets no events, and a reading
  // * that comes later starts it after all
  protected motionSensors: Record<MotionSensorName, ReturnType<typeof idleMotionSensor> & {timeoutId?: number}> = {
    gyroscope: idleMotionSensor(),
    accelerometer: idleMotionSensor()
  };
  protected handleDeviceMotion = ({rotationRate: r, acceleration: a}: DeviceMotionEvent) => {
    this.onMotionReading('gyroscope', r && r.alpha !== null && r.beta !== null && r.gamma !== null ? {x: r.alpha, y: r.beta, z: r.gamma} : undefined);
    this.onMotionReading('accelerometer', a && a.x !== null && a.y !== null && a.z !== null ? {x: a.x, y: a.y, z: a.z} : undefined);
  };

  protected onMotionReading(name: MotionSensorName, reading: MotionReading | undefined) {
    const sensor = this.motionSensors[name];
    if(sensor.freqMs === -1 || !reading) {
      return;
    }

    if(sensor.pending) {
      sensor.pending = false;
      clearTimeout(sensor.timeoutId);
      this.telegramWebView.dispatchWebViewEvent(`${name}_started`, undefined);
    }

    const now = performance.now();
    if(now - sensor.lastEvent > sensor.freqMs) {
      sensor.lastEvent = now;
      this.telegramWebView.dispatchWebViewEvent(`${name}_changed`, reading);
    }
  }

  protected _deviceOrientationFreqMs = -1;
  protected _deviceOrientationAbsolute = false;
  protected _deviceOrientationLastEvent = 0;
  protected _deviceOrientationTimeoutId: number | null = null;
  protected handleDeviceOrientation = (event: DeviceOrientationEvent) => {
    if(this._deviceOrientationTimeoutId !== null) {
      clearTimeout(this._deviceOrientationTimeoutId);
      this._deviceOrientationTimeoutId = null;

      if(event.alpha !== null && event.beta !== null && event.gamma !== null) {
        this.telegramWebView.dispatchWebViewEvent('device_orientation_started', undefined);
      } else {
        this.telegramWebView.dispatchWebViewEvent('device_orientation_failed', {error: 'UNSUPPORTED'});
        return;
      }
    }

    const shouldEmit = this._deviceOrientationFreqMs !== -1 && performance.now() - this._deviceOrientationLastEvent > this._deviceOrientationFreqMs;
    if(!shouldEmit || event.alpha === null || event.beta === null || event.gamma === null) return;

    this._deviceOrientationLastEvent = performance.now();
    this.telegramWebView.dispatchWebViewEvent('device_orientation_changed', {
      absolute: event.absolute,
      alpha: event.alpha,
      beta: event.beta,
      gamma: event.gamma
    });
  }

  protected failSensorLater(name: MotionSensorName | 'device_orientation') {
    return window.setTimeout(() => {
      this.telegramWebView.dispatchWebViewEvent(`${name}_failed`, {error: 'UNSUPPORTED'});
    }, DEVICEMOTION_TIMEOUT);
  }
  protected startMotionSensor(name: MotionSensorName, refreshRate?: number) {
    const sensor = this.motionSensors[name];
    clearTimeout(sensor.timeoutId);
    sensor.pending = true;
    sensor.freqMs = sensorPeriod(refreshRate ?? MOTION_REFRESH_RATE);
    sensor.timeoutId = this.failSensorLater(name);
    this.listenToMotion();
  }

  protected stopMotionSensor(name: MotionSensorName) {
    const sensor = this.motionSensors[name];
    clearTimeout(sensor.timeoutId);
    sensor.pending = false;
    sensor.freqMs = -1;
    this.listenToMotion();
    this.telegramWebView.dispatchWebViewEvent(`${name}_stopped`, undefined);
  }

  protected listenToMotion() {
    window.removeEventListener('devicemotion', this.handleDeviceMotion, true);
    if(Object.values(this.motionSensors).some(({freqMs}) => freqMs !== -1)) {
      window.addEventListener('devicemotion', this.handleDeviceMotion, true);
    }
  }

  protected _fileDownloadPending = false;
  protected handleFileDownload = async(event: TelegramWebViewEventMap['web_app_request_file_download']) => {
    if(this._fileDownloadPending) return;
    this._fileDownloadPending = true;

    const {telegramWebView, webViewOptions} = this;
    const managers = bindManagersToSession(this.managers);
    // * a refused request lets the next one through: left pending, every later one would go unanswered
    const cancel = () => {
      this._fileDownloadPending = false;
      telegramWebView.dispatchWebViewEvent('file_download_requested', {status: 'cancelled'});
    };

    let fileName: string;
    try {
      fileName = fileNameFromUserString(event.file_name);
      const allow = await managers.appBotsManager.checkDownloadFileParams(
        webViewOptions.botId,
        event.file_name,
        event.url
      );

      if(!allow || !this.isOnScreen()) {
        cancel();
        return;
      }
    } catch(e) {
      cancel();
      return;
    }

    showPeerPopup('popup-confirmation', {
      holdPresses: true,
      titleLangKey: 'BotDownloadPromptTitle',
      descriptionLangKey: 'BotDownloadPromptText',
      descriptionLangArgs: [
        await wrapPeerTitle({peerId: webViewOptions.botId.toPeerId()}),
        fileName
      ],
      buttons: [
        {
          langKey: 'BotDownloadAccept',
          callback: () => {
            this._fileDownloadPending = false;
            telegramWebView.dispatchWebViewEvent('file_download_requested', {status: 'downloading'});
            appDownloadManager.downloadToDisc({
              media: {
                _: 'inputWebFileLocation',
                url: 'web-app-ext:' + event.url,
                access_hash: ''
              },
              fileName,
              // * the bot may make another file under the same address
              noCache: true
            }).catch((e) => {
              this._fileDownloadPending = false;
              showPeerPopup('popup-confirmation', {
                titleLangKey: 'BotDownloadPromptTitle',
                descriptionLangKey: 'BotDownloadPromptManual',
                buttons: [
                  // <a download="..." /> only works for same-origin urls
                  {langKey: 'Confirm', callback: () => safeWindowOpen(event.url)},
                  {langKey: 'Cancel', isCancel: true}
                ]
              }).show();
            });
          }
        },
        {
          langKey: 'Cancel',
          isCancel: true
        }
      ],
      onClose: () => {
        if(this._fileDownloadPending) {
          cancel();
        }
      }
    });
  }

  protected createWebView() {
    this.invoicesAsked = new WeakSet();
    const telegramWebView = this.telegramWebView = new TelegramWebView({
      url: this.getWebViewUrl(this.webViewResultUrl.url),
      origin: this.getSameOrigin(),
      sandbox: addSameOriginForForeignPage(SANDBOX_ATTRIBUTES, this.webViewResultUrl.url),
      allow: this.getAllowAttribute(),
      onLoad: () => this.showWebViewContent()
    });
    this.mediaAccess.markApplied();
    if(this.frameLabel) {
      telegramWebView.iframe.title = this.frameLabel;
    }

    this.hideWebViewContent();
    telegramWebView.iframe.allowFullscreen = true;

    let customMethodsInFlight = 0;
    const customMethodsWaiting: Array<() => void> = [];
    const releaseCustomMethod = () => {
      if(this.destroyed || this.telegramWebView !== telegramWebView) {
        customMethodsWaiting.length = 0;
      }

      const next = customMethodsWaiting.shift();
      if(next) {
        next();
      } else {
        --customMethodsInFlight;
      }
    };

    telegramWebView.addMultipleEventsListeners({
      iframe_ready: (result) => {
        this.readyResult = result;
        // * the SDK of every new document of the frame, a page the app went to by itself included, says it before it
        // * checks the media access (Telegram Web A)
        this.mediaAccess.markApplied();
      },
      iframe_will_reload: () => {
        if(this.reloadTimeout) {
          clearTimeout(this.reloadTimeout);
          this.reloadTimeout = undefined;
        }
        customMethodsWaiting.length = 0;
        this.setupBackButton({is_visible: false});
      },
      web_app_ready: () => {
        this.showWebViewContent();
      },
      // * what a mini app sends back reaches its bot as a press of the keyboard button that opened it in the bot's chat,
      // * once (tdesktop's WebViewInstance::botSendData): an app opened otherwise - from the side menu, a link, an inline
      // * result's switch - has no such button to send it as
      web_app_data_send: ({data}) => {
        const {isSimpleWebView, fromSwitchWebView, buttonText, botId, peerId} = this.webViewOptions;
        if(
          !isSimpleWebView ||
          fromSwitchWebView ||
          buttonText === undefined ||
          peerId !== botId.toPeerId(false) ||
          this.isDataSent
        ) {
          return;
        }

        this.isDataSent = true;
        this.forceHide(true);
        this.managers.appAttachMenuBotsManager.sendWebViewData(botId, buttonText, data);
      },
      web_app_close: () => {
        this.forceHide(true);
      },
      web_app_open_link: ({url}) => {
        if(!this.isOnScreen()) {
          return;
        }

        this.managers.apiManager.getAppConfig().then((config) => {
          if(!this.isOnScreen()) {
            return;
          }

          const url_ = new URL(url);
          // * with no list from the server the web links are allowed, as in tdesktop (a full one: a shorthand
          // * such as `https:host` is a path of this page to the browser)
          const allowedProtocols = config.web_app_allowed_protocols;
          if(allowedProtocols ? allowedProtocols.includes(url_.protocol.slice(0, -1)) : isWebPageUrl(url_) && /^https?:\/\//i.test(url)) {
            safeWindowOpen(url);
          }
        })
      },
      web_app_open_tg_link: ({path_full}) => {
        if(!this.isOnScreen()) {
          return;
        }

        this.giveWay();
        hotReloadGuard.appImManager.openUrl(getWebViewTgLink(path_full), true);
      },
      web_app_open_invoice: ({slug}) => {
        if(!this.isOnScreen()) {
          telegramWebView.dispatchWebViewEvent('invoice_closed', {slug, status: 'cancelled'});
          return;
        }

        const link: InternalLink.InternalLinkInvoice = {
          _: INTERNAL_LINK_TYPE.INVOICE,
          slug
        };

        const onInvoiceClosed = (status: TelegramWebViewSendEventMap['invoice_closed']['status']) => {
          telegramWebView.dispatchWebViewEvent('invoice_closed', {slug, status});
        };

        const opening = hotReloadGuard.internalLinkProcessor.processInvoiceLink(link);
        // The invoice opener reuses its promise while a form opens. Subscribe once per frame so the page receives one close event.
        if(this.invoicesAsked.has(opening)) {
          return;
        }

        this.invoicesAsked.add(opening);
        opening.then((popupPayment) => {
          popupPayment.addEventListener('finish', onInvoiceClosed);
        }, () => {
          onInvoiceClosed('failed');
        });
      },
      web_app_request_theme: this.sendTheme,
      web_app_request_safe_area: () => this.sendSafeArea(),
      web_app_request_content_safe_area: () => this.sendContentSafeArea(),
      web_app_set_background_color: ({color}) => this.setBodyColor(color),
      web_app_set_header_color: this.setHeaderColor,
      web_app_switch_inline_query: this.switchInlineQuery,
      web_app_setup_main_button: (opts) => this.setMainButtonState(opts),
      web_app_setup_secondary_button: (opts) => this.setSecondaryButtonState({
        ...opts,
        // * it becomes a class of the footer: any other word would put a class of the app's own on it
        position: SECONDARY_BUTTON_POSITIONS.has(opts.position) ? opts.position : 'left'
      }),
      web_app_setup_back_button: this.setupBackButton,
      web_app_setup_settings_button: this.setupSettingsButton,
      web_app_setup_closing_behavior: ({need_confirmation}) => this.isCloseConfirmationNeeded = !!need_confirmation,
      web_app_open_popup: this.debouncePopupMethod(this.openPopup, 'popup_closed', {}),
      web_app_open_scan_qr_popup: () => telegramWebView.dispatchWebViewEvent('scan_qr_popup_closed', {}),
      web_app_read_text_from_clipboard: this.handleReadClipboard,
      web_app_request_write_access: this.debouncePopupMethod(async() => {
        const managers = bindManagersToSession(this.managers);
        const botId = this.webViewOptions.botId;
        const status: TelegramWebViewSendEventMap['write_access_requested'] = {status: 'allowed'};
        try {
          const canSendMessage = await managers.appBotsManager.canSendMessage(botId);
          if(!canSendMessage) {
            if(!this.isOnScreen()) throw new Error('OUT_OF_SIGHT');
            await confirmationPopup({
              holdPresses: true,
              titleLangKey: 'WebApp.WriteAccess.Title',
              descriptionLangKey: 'WebApp.WriteAccess.Description',
              descriptionLangArgs: [await wrapPeerTitle({peerId: botId.toPeerId(false)})],
              button: {
                langKey: 'OK'
              }
            });

            await managers.appBotsManager.allowSendMessage(botId);
          }
        } catch(err) {
          status.status = 'cancelled';
        }

        telegramWebView.dispatchWebViewEvent('write_access_requested', status);
      }, 'write_access_requested', {status: 'cancelled'}),
      web_app_request_phone: this.debouncePopupMethod(async() => {
        const status: TelegramWebViewSendEventMap['phone_requested'] = {status: 'sent'};
        try {
          // * a bot the user blocked is unblocked only once they agree to share the number, never by the app's asking
          await requestPhone({
            managers: this.managers,
            peerId: this.webViewOptions.botId.toPeerId(false),
            unblockBot: true,
            holdPresses: true,
            isGone: () => !this.isOnScreen()
          });
        } catch(err) {
          status.status = 'cancelled';
        }

        telegramWebView.dispatchWebViewEvent('phone_requested', status);
      }, 'phone_requested', {status: 'cancelled'}),
      web_app_request_chat: this.debouncePopupMethod(async({req_id}: TelegramWebViewEventMap['web_app_request_chat']) => {
        const managers = bindManagersToSession(this.managers);
        const botId = this.webViewOptions.botId;
        let sent = false;
        try {
          const button = await managers.appAttachMenuBotsManager.getRequestedWebViewButton(botId, req_id);
          const buttonType = button?.type;
          if(buttonType?._ !== 'buttonTypeRequestPeer' || buttonType.peer_type._ === 'requestPeerTypeCreateBot') {
            throw new Error('REQUEST_CHAT_UNSUPPORTED');
          }
          if(!this.isOnScreen()) throw new Error('OUT_OF_SIGHT');

          const requestingPeerId = botId.toPeerId(false);
          const requestedPeerIds = await selectRequestPeers({button: buttonType, requestingPeerId});
          await managers.appMessagesManager.sendBotRequestedPeer(
            requestingPeerId,
            buttonType.button_id,
            requestedPeerIds,
            {webappReqId: req_id}
          );

          sent = true;
        } catch{}

        telegramWebView.dispatchWebViewEvent(sent ? 'requested_chat_sent' : 'requested_chat_failed', {req_id});
      }, 'requested_chat_failed', ({req_id}) => ({req_id})),
      web_app_invoke_custom_method: ({req_id, method, params}) => {
        const invoke = async() => {
          let result: DataJSON.dataJSON | undefined, error: ApiError | undefined;
          try {
            result = await this.managers.appAttachMenuBotsManager.invokeWebViewCustomMethod(
              this.webViewOptions.botId,
              method,
              params
            );
          } catch(_error) {
            error = _error as ApiError;
          }

          releaseCustomMethod();
          telegramWebView.dispatchWebViewEvent('custom_method_invoked', {
            req_id,
            result: result && JSON.parse(result.data),
            error: error?.type
          });
        };

        if(customMethodsInFlight < MAX_CUSTOM_METHODS_IN_FLIGHT) {
          ++customMethodsInFlight;
          invoke();
        } else {
          customMethodsWaiting.push(invoke);
        }
      },
      web_app_biometry_get_info: () => telegramWebView.dispatchWebViewEvent('biometry_info_received', {
        available: false,
        access_requested: false,
        access_granted: false,
        token_saved: false,
        device_id: ''
      }),
      web_app_trigger_haptic_feedback: this.handleHapticFeedback,
      web_app_set_bottom_bar_color: ({color}) => {
        this.footer.style.setProperty('--bg-color', color);
        const luminance = calculateLuminance(hexToRgb(color));
        const borderColor = mixColors(luminance > 0.5 ? [0, 0, 0] : [255, 255, 255], hexToRgb(color), 0.2);
        this.footer.style.setProperty('--border-color', rgbaToHexa(borderColor));
      },
      // we can't use w3c sensors reliably with iframes unfortunately: https://w3c.github.io/sensors/#focused-area :c
      web_app_start_accelerometer: (data) => this.startMotionSensor('accelerometer', data?.refresh_rate),
      web_app_stop_accelerometer: () => this.stopMotionSensor('accelerometer'),
      web_app_start_gyroscope: (data) => this.startMotionSensor('gyroscope', data?.refresh_rate),
      web_app_stop_gyroscope: () => this.stopMotionSensor('gyroscope'),
      web_app_start_device_orientation: (data) => {
        this._deviceOrientationFreqMs = sensorPeriod(data.refresh_rate);
        this._deviceOrientationAbsolute = !!data.need_absolute && !IS_SAFARI;
        const eventName = this._deviceOrientationAbsolute ? 'deviceorientationabsolute' : 'deviceorientation';
        window.addEventListener(eventName, this.handleDeviceOrientation, true);

        this._deviceOrientationTimeoutId = this.failSensorLater('device_orientation');
      },
      web_app_stop_device_orientation: () => {
        this._deviceOrientationFreqMs = -1;
        const eventName = this._deviceOrientationAbsolute ? 'deviceorientationabsolute' : 'deviceorientation';
        window.removeEventListener(eventName, this.handleDeviceOrientation, true);
        this.telegramWebView.dispatchWebViewEvent('device_orientation_stopped', undefined);
        clearTimeout(this._deviceOrientationTimeoutId ?? undefined);
      },
      web_app_add_to_home_screen: (data) => {
        telegramWebView.dispatchWebViewEvent('home_screen_failed', {error: 'UNSUPPORTED'});
      },
      web_app_check_home_screen: (data) => {
        telegramWebView.dispatchWebViewEvent('home_screen_checked', {status: 'unsupported'});
      },
      web_app_set_emoji_status: this.handleSetEmojiStatus,
      web_app_request_emoji_status_access: this.handleEmojiStatusAccess,
      web_app_check_location: this.handleCheckLocation,
      web_app_request_location: this.handleRequestLocation,
      web_app_open_location_settings: async() => {
        const botPermission = await this.managers.appBotsManager.readBotInternalStorage(this.webViewOptions.botId, 'locationPermission');
        if(botPermission == null) return;
        this.openBotPermissions();
      },
      web_app_check_media_access: () => this.mediaAccess.check(),
      // * an app behind another one asks nothing: it is answered with what it has
      web_app_request_media_access: (data) => this.mediaAccess.request(this.isOnScreen() ? data || {} : {}),
      // * the bot's profile holds its permissions, as for the location (Telegram for iOS)
      web_app_open_media_access_settings: () => {
        if(this.mediaAccess.hasRequested()) this.openBotPermissions();
      },
      web_app_request_file_download: this.handleFileDownload,
      web_app_device_storage_save_key: async({req_id, key, value}) => {
        const error = await this.managers.appBotsManager.writeBotDeviceStorage(this.webViewOptions.botId, key, value);
        if(error) {
          this.telegramWebView.dispatchWebViewEvent('device_storage_failed', {req_id, error});
        } else {
          this.telegramWebView.dispatchWebViewEvent('device_storage_key_saved', {req_id});
        }
      },
      web_app_device_storage_get_key: async({req_id, key}) => {
        const value = await this.managers.appBotsManager.readBotDeviceStorage(this.webViewOptions.botId, key);
        this.telegramWebView.dispatchWebViewEvent('device_storage_key_received', {req_id, value: value ?? null});
      },
      web_app_device_storage_clear: async({req_id}) => {
        try {
          await this.managers.appBotsManager.clearBotDeviceStorage(this.webViewOptions.botId);
        } catch(err) {
          this.telegramWebView.dispatchWebViewEvent('device_storage_failed', {req_id, error: 'UNKNOWN_ERROR'});
          return;
        }

        this.telegramWebView.dispatchWebViewEvent('device_storage_cleared', {req_id});
      },
      web_app_request_fullscreen: () => {
        if(document.fullscreenElement === this.body) {
          this.telegramWebView.dispatchWebViewEvent('fullscreen_failed', {error: 'ALREADY_FULLSCREEN'});
          return;
        }

        if(!this.isOnScreen()) {
          this.telegramWebView.dispatchWebViewEvent('fullscreen_failed', {error: 'UNSUPPORTED'});
          return;
        }

        this.body.requestFullscreen().catch((err) => {
          console.error(err);
          this.telegramWebView.dispatchWebViewEvent('fullscreen_failed', {error: 'UNSUPPORTED'});
        });
      },
      web_app_exit_fullscreen: () => {
        if(document.fullscreenElement === this.body) {
          document.exitFullscreen();
        }

        telegramWebView.dispatchWebViewEvent('fullscreen_changed', {is_fullscreen: false});
      },
      web_app_secure_storage_save_key: ({req_id}) => telegramWebView.dispatchWebViewEvent('secure_storage_failed', {req_id, error: 'UNSUPPORTED'}),
      web_app_secure_storage_get_key: ({req_id}) => telegramWebView.dispatchWebViewEvent('secure_storage_failed', {req_id, error: 'UNSUPPORTED'}),
      web_app_secure_storage_restore_key: ({req_id}) => telegramWebView.dispatchWebViewEvent('secure_storage_failed', {req_id, error: 'UNSUPPORTED'}),
      web_app_secure_storage_clear: ({req_id}) => telegramWebView.dispatchWebViewEvent('secure_storage_failed', {req_id, error: 'UNSUPPORTED'}),
      web_app_share_to_story: () => {
        toastNew({langPackKey: 'BotStorySharingNotSupported'});
      },
      web_app_send_prepared_message: this.debouncePopupMethod(async({id}) => {
        let message: MessagesPreparedInlineMessage.messagesPreparedInlineMessage;
        try {
          message = await this.managers.appBotsManager.getPreparedMessage(this.webViewOptions.botId, id);
        } catch{
          this.telegramWebView.dispatchWebViewEvent('prepared_message_failed', {error: 'MESSAGE_EXPIRED'});
          return;
        }

        if(!this.isOnScreen()) {
          this.telegramWebView.dispatchWebViewEvent('prepared_message_failed', {error: 'USER_DECLINED'});
          return;
        }

        showWebAppPreparedMessagePopup({
          message,
          botId: this.webViewOptions.botId,
          onFinish: (error) => {
            if(error) {
              this.telegramWebView.dispatchWebViewEvent('prepared_message_failed', {error});
            } else {
              this.telegramWebView.dispatchWebViewEvent('prepared_message_sent', undefined);
              this.forceHide(true);
            }
          }
        });
      }, 'prepared_message_failed', {error: 'USER_DECLINED'}),
      web_app_verify_age: async({passed, age}) => {
        const managers = bindManagersToSession(this.managers);
        if(!passed) return;
        // * opened for the check alone, the app has nothing more to do (Android's `setOnVerifiedAge`)
        if(this.onAgeVerified) this.forceHide(true);
        const config = await managers.apiManager.getAppConfig();

        // * only the configured age-verification bot may attest age — otherwise any
        // * third-party Mini App could self-enable sensitive content
        const verifyAgeBotUsername = (config.verify_age_bot_username ?? 'TelegramAge').toLowerCase();
        const usernames = await managers.appPeersManager.getPeerActiveUsernames(this.getPeerId());
        if(!usernames.some((username) => username?.toLowerCase() === verifyAgeBotUsername)) {
          return;
        }

        const minAge = config.verify_age_min ?? 18;
        if(age < minAge) {
          toastNew({langPackKey: 'AgeVerification.Failed'});
          return;
        }

        // * it opens what is hidden: only once the server has agreed
        try {
          await managers.appPrivacyManager.notifyAgeVerified();
        } catch(err) {
          toastError(err as ApiError, 'age check save error', managers);
          return;
        }

        this.onAgeVerified?.();
      }
    });

    telegramWebView.iframe.classList.add('payment-verification');
    return telegramWebView;
  }

  public getPeerId() {
    if(this.attachMenuBot) {
      return this.attachMenuBot.bot_id.toPeerId(false);
    } else {
      return this.webViewOptions.botId.toPeerId(false);
    }
  }

  public async getTitle(plain: true): Promise<string>;
  public async getTitle(plain: false): Promise<HTMLElement>;
  public async getTitle(plain: boolean): Promise<string | HTMLElement> {
    const {app} = this.webViewOptions;
    const title = app?._ === 'botApp' ? app.title : this.attachMenuBot?.short_name;
    if(title) {
      if(plain) {
        return title;
      }

      return wrapEmojiTextSpan(title);
    }

    const peerId = this.getPeerId();
    return plain ? getPeerTitle({peerId, plainText: true}) : wrapPeerTitle({peerId});
  }

  private isOnScreen() {
    return this.isInForeground?.() ?? true;
  }
  private giveWay() {
    if(this.body.contains(getFullScreenElement())) {
      cancelFullScreen();
    }

    this.collapse?.();
  }

  public notifyVisible(visible: boolean) {
    this.telegramWebView?.dispatchWebViewEvent('visibility_changed', {is_visible: visible});
  }

  public async init(mountCallback: () => MaybePromise<void>, plainTitle?: string) {
    const managers = bindManagersToSession(this.managers);
    const [title, label] = await Promise.all([
      (!this.attachMenuBot || !IS_WEB_APP_BROWSER_SUPPORTED) ? this.getTitle(false) : undefined,
      plainTitle ?? this.getTitle(true)
    ]);
    if(this.destroyed) {
      return;
    }

    this.frameLabel = label;

    if(title) {
      this.title.append(title);
    }

    let hasIcon = false;
    const iconSpan = document.createElement('span');
    this.iconElement = iconSpan;
    try {
      const attachMenuBot = this.attachMenuBot ?? await managers.appAttachMenuBotsManager.getAttachMenuBot(this.webViewOptions.botId);
      if(this.destroyed) {
        return;
      }

      const icon = getAttachMenuBotIcon(attachMenuBot);
      if(icon) {
        await wrapAttachBotIcon({
          element: iconSpan,
          doc: icon.icon as Document.document,
          size: 80,
          textColor: () => 'secondary-text-color',
          strokeWidth: () => .5
        });
        if(this.destroyed) {
          return;
        }

        hasIcon = true;
      }
    } catch(err) {}

    if(this.destroyed) {
      return;
    }

    const botInfo = await this.getBotInfo();
    if(this.destroyed) {
      return;
    }

    const bodyColorFromSettings = themeController.isNight() ? botInfo?.app_settings?.background_dark_color : botInfo?.app_settings?.background_color;
    const headerColorFromSettings = themeController.isNight() ? botInfo?.app_settings?.header_dark_color : botInfo?.app_settings?.header_color;

    if(botInfo?.app_settings?.placeholder_path) {
      const {svg, path} = createSvgFromBytes(botInfo.app_settings.placeholder_path);
      path.setAttributeNS(null, 'fill', 'currentColor');
      this.iconElement = svg;
      hasIcon = true;
    }

    if(hasIcon) {
      this.iconElement?.classList.add('web-app-icon');
    } else {
      this.iconElement = undefined;
    }

    await this.mediaAccess.load();
    if(this.destroyed) {
      return;
    }

    const telegramWebView = this.createWebView();

    this.setBodyColor(bodyColorFromSettings ? rgbIntToHex(bodyColorFromSettings) : this.getThemeParams().bg_color);
    this.setHeaderColor(headerColorFromSettings ? {color: rgbIntToHex(headerColorFromSettings)} : {color_key: 'bg_color'});
    if(this.iconElement) {
      this.body.prepend(this.iconElement, telegramWebView.iframe);
    } else {
      this.body.prepend(telegramWebView.iframe);
    }

    this.listenerSetter.add(this.body)('fullscreenchange', () => {
      const isFullscreen = document.fullscreenElement === this.body;
      this.telegramWebView?.dispatchWebViewEvent('fullscreen_changed', {is_fullscreen: isFullscreen});
      this.sendContentSafeArea();
      this.body.classList.toggle('is-fullscreen', isFullscreen);
    });

    Promise.resolve(mountCallback()).then(() => {
      if(this.destroyed) {
        return;
      }

      telegramWebView.onMount();
      this.webViewMounted = true;
      // Wait until the Mini App is mounted because browsers reject fullscreen requests on detached elements.
      if(this.webViewOptions.fullscreen || this.webViewResultUrl?.pFlags.fullscreen) {
        Promise.resolve().then(() => this.body.requestFullscreen()).catch((err) => {
          if(this.destroyed) {
            return;
          }

          console.error(err);
          this.telegramWebView?.dispatchWebViewEvent('fullscreen_failed', {error: 'UNSUPPORTED'});
        });
      }

      if(!this.joinChat && !this.webViewOptions.isSimpleWebView && (this.webViewResultUrl as WebViewResult.webViewResultUrl).query_id) {
        setTimeout(() => this.prolongWebView(), 50e3);
      }
    });
  }

  private prolongWebView() {
    // * the first prolongation is 50s after the mount: the app may be closed by then, the account switched
    const queryId = this.webViewResultUrl.query_id;
    if(this.destroyed || !queryId) {
      return;
    }

    this.managers.appAttachMenuBotsManager.prolongWebView({
      queryId,
      ...this.webViewOptions
    }).then(() => {
      if(this.destroyed) {
        return;
      }

      setTimeout(() => {
        if(this.destroyed) {
          return;
        }

        this.prolongWebView();
      }, 50e3);
    }, (err: ApiError) => {
      if(this.destroyed) {
        return;
      }

      if(err.type === 'QUERY_ID_INVALID') {
        this.forceHide(true);
      } else {
        console.error('web app prolong error', err);
      }
    });
  }
}
