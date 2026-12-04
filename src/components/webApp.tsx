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
import I18n from '@lib/langPack';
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
import {getServerTime} from '@stores/serverTime';
import {MyDocument} from '@appManagers/appDocsManager';
import showWebAppLocationAccessPopup from '@components/popups/webAppLocationAccess';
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

const SANDBOX_ATTRIBUTES = [
  'allow-scripts',
  'allow-popups',
  'allow-forms',
  'allow-modals',
  'allow-storage-access-by-user-activation',
  // * a 3D game made as a mini app captures the mouse as one sent as a game does (GAME_SANDBOX_ATTRIBUTES)
  'allow-pointer-lock'
].join(' ');

export const DEVICEMOTION_TIMEOUT = 500;

// * how often a motion sensor's readings go to a mini app that did not say (web_app_start_gyroscope's refresh_rate)
const MOTION_REFRESH_RATE = 1000;
type MotionSensorName = 'gyroscope' | 'accelerometer';
type MotionReading = TelegramWebViewSendEventMap['gyroscope_changed'];
// * how often a sensor is read, from the rate a mini app asks for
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

// * what a popup of a mini app may hold (the Bot API's PopupParams), which its own library keeps to. A page can post the
// * event past it, and the tab waits while a popup of any size is laid out: such a popup is not shown (Web A's rule)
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
  // * closed before its page is gone: a close on its way, or of the page
  onClosing?: () => void,
  joinChat?: {
    queryIds: Long[]
  }
};

/**
 * What tells one opened app from another (`cacheKey`): the same app asked for again is shown, not opened twice. An app
 * joining a chat (`joinChatQueryId`) is the one of its join
 */
export function getWebAppCacheKey(options: Partial<RequestWebViewOptions>, joinChatQueryId?: Long) {
  // * an empty start parameter or url (a `?startapp` link) is none, as an omitted one is
  const parts: (string | number)[] = [options.botId, options.startParam || undefined, options.url || undefined];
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
    // * a named app (t.me/bot/app): another one of the same bot, asked for with the same start, is another app
    parts.push('app', options.app.id);
  }

  if(joinChatQueryId !== undefined) {
    parts.push('join', joinChatQueryId);
  }

  return JSON.stringify(parts); // * a url holds '-' too: joined, it could pass for another key
}

// * the views of a chat that write into its own input: a query switched into the chat lands there
const CONVERSATION_TYPES: Set<ChatType> = new Set([ChatType.Chat, ChatType.Discussion, ChatType.Saved]);

export default class WebApp {
  private telegramWebView: TelegramWebView;
  private webViewResultUrl: WebViewResult.webViewResultUrl;
  private webViewOptions: RequestWebViewOptions;
  private attachMenuBot: AttachMenuBot;
  private botInfo: BotInfo.botInfo;
  private isCloseConfirmationNeeded: boolean;
  // * the user's close waiting for their word: the app closing itself meanwhile takes it away with it
  private closeConfirmation: PopupPeerHandle;
  private lastHeaderColor: TelegramWebViewEventMap['web_app_set_header_color'];
  private showSettingsButton: boolean;
  private readyResult: TelegramWebViewEventMap['iframe_ready'];
  private reloadTimeout: number;
  private isDataSent: boolean;
  private iconElement: HTMLElement | SVGElement;
  // * the frame's name for a screen reader, given to each frame made for the app (a reload makes a new one)
  private frameLabel: string;
  private listenerSetter: ListenerSetter;
  private destroyed: boolean;
  private joinChat: WebAppLaunchOptions['joinChat'];
  private joinChatDecisionHandled: boolean;
  // * the payment forms this app's page asked for: one asked for again while it is being opened is the same form, and
  // * the page is told of its end once. A page reloaded into a new frame asks anew
  private invoicesAsked: WeakSet<Promise<unknown>>;
  // private mainButtonText: HTMLElement;

  public header: HTMLElement;
  public title: HTMLElement;
  public body: HTMLElement;

  public footer: HTMLElement;
  private setMainButtonState: (state: TelegramWebViewEventMap['web_app_setup_main_button']) => void;
  private setSecondaryButtonState: (state: TelegramWebViewEventMap['web_app_setup_secondary_button']) => void;
  private footerCleanup: () => void;

  private fullscreenButtons: HTMLElement;

  // * `byApp`: the app closes itself (web_app_close, its data or message sent, ...), which asks nothing - as tdesktop's
  // * requestClose: only a close the user asks for confirms, when the app wants it (web_app_setup_closing_behavior)
  private forceHide: (byApp?: boolean) => void;
  private onBackStatus: (visible: boolean) => void;
  // * the in-app browser it is a page of: whether that page is on screen (not one in the background, nor in a minimized
  // * browser), and minimizing the browser. A popup that hosts it is always on screen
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

    const fullscreenCloseButton = ButtonIcon('close');
    const fullscreenMoreButton = ButtonMenuToggle({
      listenerSetter: this.listenerSetter,
      buttons: this.getMenuButtons(),
      direction: 'bottom-left'
    });
    this.fullscreenButtons.append(fullscreenMoreButton, fullscreenCloseButton);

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
    this.telegramWebView?.setOrigin(this.getSameOrigin());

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
    let mainButtonRef: HTMLElement;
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
    let secondaryButtonRef: HTMLElement;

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
      // verify: () => (this.attachMenuBot && this.attachMenuBot.pFlags.has_settings) || this.webViewOptions.hasSettings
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
      onClick: () => {
        const fallbackReload = () => {
          const oldWebView = this.telegramWebView;
          const telegramWebView = this.createWebView();
          oldWebView.iframe.replaceWith(telegramWebView.iframe);
          oldWebView.destroy();
          telegramWebView.onMount();
        };

        if(!this.readyResult?.reload_supported) {
          fallbackReload();
          return;
        }

        this.reloadTimeout = window.setTimeout(() => {
          this.reloadTimeout = undefined;
          fallbackReload();
        }, 300);

        this.telegramWebView.dispatchWebViewEvent('reload_iframe', undefined);
      },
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
      onClick: () => openBotPrivacyPolicy(this.botInfo, () => {
        this.forceHide();
        hotReloadGuard.appImManager.setInnerPeer({peerId: botPeerId});
        this.managers.appMessagesManager.sendText({peerId: botPeerId, text: '/privacy'});
      }),
      verify: async() => !!(await this.getBotInfo())
    }, {
      icon: 'flag',
      text: 'ReportChat',
      onClick: () => {
        showPeerReport(botPeerId);
      },
      verify: async() => canReportBot(botPeerId, await this.managers.appUsersManager.getUser(botId))
    }, /* {
      icon: 'plusround',
      text: 'WebApp.InstallBot',
      onClick: () => {
        hotReloadGuard.appImManager.toggleBotInAttachMenu(botId, true).then(async(attachMenuBot) => {
          this.attachMenuBot = attachMenuBot;
        });
      },
      verify: () => this.attachMenuBot && this.attachMenuBot.pFlags.inactive
    },  */{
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

  // * the window has no notch or system bars of its own to keep clear of (tdesktop answers zeros as well)
  protected sendSafeArea() {
    this.telegramWebView.dispatchWebViewEvent('safe_area_changed', {top: 0, left: 0, right: 0, bottom: 0});
  }

  // * the full screen's close and menu buttons lie over the top of the page
  protected sendContentSafeArea() {
    this.telegramWebView.dispatchWebViewEvent('content_safe_area_changed', {
      top: document.fullscreenElement === this.body ? 56 : 0,
      left: 0,
      right: 0,
      bottom: 0
    });
  }

  protected setHeaderColor = (color: WebApp['lastHeaderColor'] = this.lastHeaderColor) => {
    this.lastHeaderColor = color;

    let backgroundColor: string;
    const hex = color.color;
    if(hex) {
      const rgb = hexToRgb(hex);
      const luminance = calculateLuminance(rgb);
      const textColor = getTextColor(luminance);
      const textOpacity = calculateOpacity(luminance, 2.5);
      const textRgbColor = rgbaToRgb([...textColor, textOpacity], rgb);
      // const borderColor = rgbaToRgb([...rgb, 1 - 0.08], rgb || rgbaToRgb([255, 255, 255, 0.08], rgb));
      backgroundColor = hex;
      const primaryTextColor = `rgb(${textColor.join(',')})`;
      this.title.style.color = primaryTextColor;
      this.header.style.setProperty('--primary-text-color', primaryTextColor);
      this.header.style.setProperty('--secondary-text-color', `rgb(${textRgbColor.join(', ')})`);
      this.header.style.setProperty('--light-secondary-text-color', `rgba(${textColor.join(', ')}, ${0.08})`);
      // this.header.style.setProperty('--border-color', `rgb(${borderColor.join(', ')})`);
      this.header.style.setProperty('--border-color', `rgba(${textColor.join(', ')}, ${0.08})`);
    } else {
      backgroundColor = this.getThemeParams()[color.color_key];
      this.title.style.color = '';
      this.header.style.removeProperty('--primary-text-color');
      this.header.style.removeProperty('--secondary-text-color');
      this.header.style.removeProperty('--light-secondary-text-color');
      this.header.style.removeProperty('--border-color');
    }

    this.header.style.backgroundColor = backgroundColor;
  };

  protected setBodyColor = (color: string) => {
    this.body.style.backgroundColor = color;
  };

  protected switchInlineQuery = async({
    query,
    chat_types
  }: TelegramWebViewEventMap['web_app_switch_inline_query']) => {
    // * the query opens a chat and writes into it: an app out of sight takes the user nowhere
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
    let peerId: PeerId, threadId: number, canSend = true;
    if(chat_types?.length) {
      peerId = await showPickUser3Popup(chat_types, ['send_inline']);
      // * the topic open now, for the chat open now
      const {chat} = appImManager;
      threadId = peerId === chat?.peerId ? chat.threadId : undefined;
    } else {
      // * into the chat (and topic) the app was opened in, not the one open now; an app opened from none - the side
      // * menu, or an invite's check, whose peer is the chat not joined yet or its bot - has nowhere to put it
      // * (tdesktop's botSwitchInlineQuery without a context thread)
      ({peerId, threadId} = this.webViewOptions);
      if(!peerId || this.joinChat) {
        return;
      }

      // * a basic group upgraded while the app was open is the supergroup now
      peerId = await managers.appPeersManager.getPeerMigratedTo(peerId) || peerId;
      // * one it cannot be put in is said so, and not opened (tdesktop's switchInlineQuery); the picker lists only those
      canSend = await managers.appMessagesManager.canSendToPeer(peerId, threadId, 'send_inline');
    }

    // * a switch of the account meanwhile takes the app's chat away with it
    if(isSessionLeaving(getManagersSession(managers))) {
      return;
    }

    if(!canSend) {
      toastNew({langPackKey: 'GlobalAttachInlineRestricted'});
      return;
    }

    // * the chat's own conversation in sight takes the query as it is; another view of it (its scheduled messages), or
    // * one a phone's other column (the bot's profile) or the chat list of a narrow window covers, is left for it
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
    this.onBackStatus(is_visible);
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
    clearTimeout(this.reloadTimeout);
    Object.values(this.motionSensors).forEach(({timeoutId}) => clearTimeout(timeoutId));
    clearTimeout(this._deviceOrientationTimeoutId);
    // * removed as they were added, in the capture phase: a listener removed without it stays
    window.removeEventListener('devicemotion', this.handleDeviceMotion, true);
    window.removeEventListener('deviceorientation', this.handleDeviceOrientation, true);
    window.removeEventListener('deviceorientationabsolute', this.handleDeviceOrientation, true);
    this.footerCleanup?.();
  }


  protected debouncePopupMethod<T extends AnyFunction, K extends keyof TelegramWebViewSendEventMap>(
    callback: T,
    resultType: K,
    debouncedResult: TelegramWebViewSendEventMap[K]
  ) {
    let isOpen = false, debouncing = false;
    return (async(...args: any[]) => {
      if(isOpen) {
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
        this.telegramWebView.dispatchWebViewEvent(resultType, debouncedResult);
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

    if(this.attachMenuBot && !this.attachMenuBot.pFlags.inactive) try {
      const permission = await navigator.permissions.query({
        // @ts-ignore
        name: 'clipboard-read'
      });

      if(permission.state === 'granted') {
        result.data = await navigator.clipboard.readText();
      }
    } catch(error) {
      console.error('clipboard read error', error);
    }

    this.telegramWebView.dispatchWebViewEvent('clipboard_text_received', result);
  };

  protected handleHapticFeedback = (data: TelegramWebViewEventMap['web_app_trigger_haptic_feedback']) => {
    if(!navigator.vibrate) {
      return;
    }

    let pattern: number[];
    switch(data.type) {
      case 'impact':
        switch(data.impact_style) {
          case 'light':
            pattern = [60];
            break;
          case 'medium':
            pattern = [70];
            break;
          case 'heavy':
            pattern = [80]
            break;
          case 'rigid':
            pattern = [50]
            break;
          case 'soft':
            pattern = [55]
            break;
        }
        break
      case 'notification':
        switch(data.notification_type) {
          case 'error':
            pattern = [40, 60, 40, 60, 65, 60, 40];
            break;
          case 'success':
            pattern = [50, 60, 65];
            break;
          case 'warning':
            pattern = [65, 60, 40];
            break;
        }
        break;
      case 'selection_change':
        pattern = [30];
        break;
    }

    if(pattern) {
      navigator.vibrate(pattern);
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
              document_id: doc.id, // * the emoji the popup showed
              until: duration ? getServerTime() + duration : undefined // * by the server's clock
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

    const defaultEmojis = await managers.appStickersManager.getLocalStickerSet('inputStickerSetEmojiDefaultStatuses')
    showWebAppEmojiStatusAccessPopup({
      botId: webViewOptions.botId.toPeerId(),
      defaultStatusEmojis: defaultEmojis.documents as MyDocument[],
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
      navigator.geolocation.getCurrentPosition((pos) => {
        this.telegramWebView.dispatchWebViewEvent('location_requested', {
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
        this.telegramWebView.dispatchWebViewEvent('location_requested', {available: false});
      });
    }

    if(!botPermission) {
      if(this._requestLocationPopup) return;
      this._requestLocationPopup = true;
      showWebAppLocationAccessPopup({
        botId: this.webViewOptions.botId.toPeerId(),
        onFinish: async(result) => {
          this._requestLocationPopup = false;
          // * the answer is for this request whether or not it is remembered - in the account it was asked in, while the tab
          // * is in it
          try {
            await this.managers.appBotsManager.writeBotInternalStorage(this.webViewOptions.botId, 'locationPermission', String(result));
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

  protected onMotionReading(name: MotionSensorName, reading: MotionReading) {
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
    if(!shouldEmit) return;

    this._deviceOrientationLastEvent = performance.now();
    this.telegramWebView.dispatchWebViewEvent('device_orientation_changed', {
      absolute: event.absolute,
      alpha: event.alpha,
      beta: event.beta,
      gamma: event.gamma
    });
  }

  // * a sensor that has not started in time is told it failed
  protected failSensorLater(name: MotionSensorName | 'device_orientation') {
    return window.setTimeout(() => {
      this.telegramWebView.dispatchWebViewEvent(`${name}_failed`, {error: 'UNSUPPORTED'});
    }, DEVICEMOTION_TIMEOUT);
  }

  // * a sensor started (at the rate asked for, else the default one) or stopped: only its own state and its time to
  // * answer change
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

  // * devicemotion is listened to while a sensor reads it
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
      // * the name the user reads is the one saved, its direction marks drawn as `_` (tdesktop's download box)
      fileName = fileNameFromUserString(event.file_name);
      const allow = await managers.appBotsManager.checkDownloadFileParams(
        webViewOptions.botId,
        event.file_name,
        event.url
      );

      if(!allow) {
        cancel();
        return;
      }
    } catch(e) {
      cancel();
      return;
    }

    showPeerPopup('popup-confirmation', {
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
            // try downloading with fetch
            appDownloadManager.downloadToDisc({
              media: {
                _: 'inputWebFileLocation',
                url: 'web-app-ext:' + event.url,
                access_hash: ''
              },
              fileName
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
      url: this.getWebViewUrl(this.webViewResultUrl.url), // fixme
      origin: this.getSameOrigin(),
      sandbox: addSameOriginForForeignPage(SANDBOX_ATTRIBUTES, this.webViewResultUrl.url),
      allow: 'camera; microphone; geolocation; accelerometer; gyroscope; magnetometer; device-orientation; clipboard-write;',
      onLoad: () => this.showWebViewContent()
    });
    if(this.frameLabel) {
      telegramWebView.iframe.title = this.frameLabel;
    }

    this.hideWebViewContent();
    telegramWebView.iframe.allowFullscreen = true;

    let customMethodsInFlight = 0;
    const customMethodsWaiting: Array<() => void> = [];
    // * a call that ends hands its place to the one that waited longest; those that waited past the app's end
    // * (closed, its web view made anew) are not made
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
      },
      iframe_will_reload: () => {
        if(this.reloadTimeout) {
          clearTimeout(this.reloadTimeout);
          this.reloadTimeout = undefined;
        }

        // * what the document that goes asked for is not made for the one that comes
        customMethodsWaiting.length = 0;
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
          // * an app out of sight, or gone out of sight while the list was read, opens nothing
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
        // * an app out of sight does not take the client elsewhere; one on screen gives way to what its link opens -
        // * a chat with a draft of its text among them - and the user sees it before any key of theirs reaches it
        if(!this.isOnScreen()) {
          return;
        }

        this.giveWay();
        hotReloadGuard.appImManager.openUrl(getWebViewTgLink(path_full));
      },
      web_app_open_invoice: ({slug}) => {
        const link: InternalLink.InternalLinkInvoice = {
          _: INTERNAL_LINK_TYPE.INVOICE,
          slug
        };

        const onInvoiceClosed = (status: TelegramWebViewSendEventMap['invoice_closed']['status']) => {
          telegramWebView.dispatchWebViewEvent('invoice_closed', {slug, status});
        };

        const opening = hotReloadGuard.internalLinkProcessor.processInvoiceLink(link);
        if(this.invoicesAsked.has(opening)) {
          return;
        }

        this.invoicesAsked.add(opening);
        opening.then((popupPayment) => {
          popupPayment.addEventListener('finish', onInvoiceClosed);
        }, () => { // * an invoice that does not open (a bad slug, a form the server refuses) is a failed one, as in tdesktop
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
      web_app_setup_secondary_button: (opts) => this.setSecondaryButtonState(opts),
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
        // * a check that fails is a request that did not go through: the app is answered all the same
        try {
          const canSendMessage = await managers.appBotsManager.canSendMessage(botId);
          if(!canSendMessage) {
            await confirmationPopup({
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
            unblockBot: true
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
      }, 'requested_chat_failed', {req_id: ''}),
      web_app_invoke_custom_method: ({req_id, method, params}) => {
        const invoke = async() => {
          let result: DataJSON.dataJSON, error: ApiError;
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
        this._deviceOrientationAbsolute = data.need_absolute && !IS_SAFARI;
        const eventName = this._deviceOrientationAbsolute ? 'deviceorientationabsolute' : 'deviceorientation';
        window.addEventListener(eventName, this.handleDeviceOrientation, true);

        this._deviceOrientationTimeoutId = this.failSensorLater('device_orientation');
      },
      web_app_stop_device_orientation: () => {
        this._deviceOrientationFreqMs = -1;
        const eventName = this._deviceOrientationAbsolute ? 'deviceorientationabsolute' : 'deviceorientation';
        window.removeEventListener(eventName, this.handleDeviceOrientation, true);
        this.telegramWebView.dispatchWebViewEvent('device_orientation_stopped', undefined);
        clearTimeout(this._deviceOrientationTimeoutId);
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
        hotReloadGuard.appImManager.setInnerPeer({peerId: this.webViewOptions.botId.toPeerId()});
        hotReloadGuard.appSidebarRight.toggleSidebar(true);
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
        } catch(err) {
          this.telegramWebView.dispatchWebViewEvent('prepared_message_failed', {error: (err as any).code});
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
        const config = await managers.apiManager.getAppConfig();

        // * only the configured age-verification bot may attest age — otherwise any
        // * third-party Mini App could self-enable sensitive content
        const verifyAgeBotUsername = (config.verify_age_bot_username ?? 'TelegramAge').toLowerCase();
        const usernames = await managers.appPeersManager.getPeerActiveUsernames(this.getPeerId());
        if(!usernames.some((username) => username.toLowerCase() === verifyAgeBotUsername)) {
          return;
        }

        const minAge = config.verify_age_min ?? 18;
        if(age < minAge) {
          toastNew({langPackKey: 'AgeVerification.Failed'});
          return;
        }

        await managers.appPrivacyManager.notifyAgeVerified();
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
    // * a named app (t.me/bot/app) by its own name, as tdesktop titles it (WebViewInstance::requestApp; one with none,
    // * by its bot's), an app of the attachment menu by its name there, any other by its bot's
    const {app} = this.webViewOptions;
    const title = app?._ === 'botApp' ? app.title : this.attachMenuBot?.short_name;
    if(title) {
      if(plain) {
        return title;
      }

      return wrapEmojiTextSpan(title); // * in a direction of its own, as a peer's title is
    }

    const peerId = this.getPeerId();
    return plain ? getPeerTitle({peerId, plainText: true}) : wrapPeerTitle({peerId});
  }

  private isOnScreen() {
    return this.isInForeground?.() ?? true;
  }

  // * leaves full screen (its own, or its frame's) and minimizes the in-app browser: what is under it is seen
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
    // * the frame's label is the title as text: an emoji drawn as a picture is none of the header's text. An opener that
    // * has it already (the tab of the app's page) hands it over
    const [title, label] = await Promise.all([
      (!this.attachMenuBot || !IS_WEB_APP_BROWSER_SUPPORTED) && this.getTitle(false),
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
    this.iconElement = document.createElement('span');
    /* if(this.webViewOptions.app) {

    } else  */try {
      const attachMenuBot = this.attachMenuBot ?? await managers.appAttachMenuBotsManager.getAttachMenuBot(this.webViewOptions.botId);
      if(this.destroyed) {
        return;
      }

      const icon = getAttachMenuBotIcon(attachMenuBot);
      if(icon) {
        await wrapAttachBotIcon({
          element: this.iconElement,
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


    const bodyColorFromSettings = themeController.isNight() ? botInfo.app_settings?.background_dark_color : botInfo.app_settings?.background_color;
    const headerColorFromSettings = themeController.isNight() ? botInfo.app_settings?.header_dark_color : botInfo.app_settings?.header_color;

    if(botInfo?.app_settings?.placeholder_path) {
      const {svg, path} = createSvgFromBytes(botInfo.app_settings.placeholder_path);
      path.setAttributeNS(null, 'fill', 'currentColor');
      this.iconElement = svg;
      hasIcon = true;
    }

    if(hasIcon) {
      this.iconElement.classList.add('web-app-icon');
    } else {
      this.iconElement = undefined;
    }

    const telegramWebView = this.createWebView();

    this.setBodyColor(bodyColorFromSettings ? rgbIntToHex(bodyColorFromSettings) : this.getThemeParams().bg_color);
    this.setHeaderColor(headerColorFromSettings ? {color: rgbIntToHex(headerColorFromSettings)} : {color_key: 'bg_color'});
    this.body.prepend(...[this.iconElement, telegramWebView.iframe].filter(Boolean));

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

      // * an element outside the document cannot be shown in full screen: the page is in it once it is mounted
      if(this.webViewOptions.fullscreen || this.webViewResultUrl?.pFlags.fullscreen) {
        // * a browser with no full screen for elements answers as one that refuses it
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
    if(this.destroyed) {
      return;
    }

    this.managers.appAttachMenuBotsManager.prolongWebView({
      queryId: (this.webViewResultUrl as WebViewResult.webViewResultUrl).query_id,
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
