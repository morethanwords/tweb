import {createSignal, For, onCleanup, onMount, Show} from 'solid-js';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import lottieLoader from '@lib/lottie/lottieLoader';
import ButtonIcon from '@components/buttonIcon';
import rootScope from '@lib/rootScope';
import Row from '@components/rowTsx';
import {i18n, LangPackKey} from '@lib/langPack';
import SliderSuperTab, {SliderSuperTabConstructable, SliderSuperTabEventable} from '@components/sliderTab';
import {AccountAuthorizations, Authorization, ConnectedBot} from '@layer';
import lastItem from '@helpers/array/lastItem';
import {attachClickEvent, isTouchPress} from '@helpers/dom/clickEvent';
import {refocusIfLost} from '@helpers/dom/focusTrap';
import Section from '@components/section';
import apiManagerProxy from '@lib/apiManagerProxy';
import useStars, {hasTonTransactions} from '@stores/stars';
import {renderPeerProfile} from '@components/peerProfile';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import showMyQrCodePopup from '@components/popups/myQrCode';
import showSendGiftPicker from '@components/popups/sendGiftPicker';
import {formatNanoton} from '@helpers/paymentsWrapCurrencyAmount';
import showLogOutPopup from '@components/popups/logOut';
import askQuestion, {openTelegramFaq} from '@components/askQuestion';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import InputSearch from '@components/inputSearch';
import Scrollable from '@components/scrollable2';
import InlinePortal from '@helpers/solid/inlinePortal';
import cancelEvent from '@helpers/dom/cancelEvent';
import isImeKeyEvent from '@helpers/dom/isImeKeyEvent';
import SettingsSearchResults from '@components/sidebarLeft/settingsSearchResults';
import TransitionSlider from '@components/transition';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {SettingsSearchItem} from '@lib/settingsSearch';
import {openSettingsSearchItem} from '@lib/settingsSearch/navigate';
import {ROOT_SECTION_ID} from '@lib/settingsSearch/registry';
import {bumpRecentSettingsSearch} from '@lib/settingsSearch/recent';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getAppVersionText} from '@config/app';
import {getKeptFlags} from '@config/modes';
import styles from '@components/sidebarLeft/tabs/settings.module.scss';
import type {WalletStatus} from '@appManagers/appWalletManager';
import bigInt from 'big-integer';
import {splitGrams} from '@components/wallet/format';
import {isWalletAvailable, isWalletReleased} from '@lib/wallet/release';

const WALLET_BALANCE_SHOWN_FROM = 10_000_000;
/** the Money row's "New" goes four weeks after the wallet came out, 2026-09-29 (Android TextCell.applyNewSpanTimed) */
const WALLET_NEW_UNTIL = 1790679020 + 4 * 7 * 86400;

type SubTabConfig = {
  icon: Icon;
  text: LangPackKey;
  tabConstructor: SliderSuperTabConstructable;
  getInitArgs?: () => any[];
  args?: any;
};

const makeSubTabConfig = (
  icon: Icon,
  text: LangPackKey,
  tabConstructor: SliderSuperTabConstructable,
  fromTab: any
): SubTabConfig => {
  let getInitArgs: (() => any[]) | undefined;
  const g = (tabConstructor as any).getInitArgs;
  if(g) {
    getInitArgs = () => [g(fromTab)];
  }
  return {
    icon,
    text,
    tabConstructor,
    getInitArgs,
    args: getInitArgs?.()
  };
};

const Settings = () => {
  const promiseCollector = usePromiseCollector();
  const [tab] = useSuperTab();

  const searchBtn = ButtonIcon('search', {ariaLabel: 'Search'});
  const btnMenu = ButtonMenuToggle({
    listenerSetter: tab.listenerSetter,
    direction: 'bottom-left',
    buttonOptions: {ariaLabel: 'MultiAccount.More'},
    buttons: [{
      icon: 'edit',
      text: 'EditAccount.Title',
      onClick: () => tab.slider.createTab(hotReloadGuard.tabs.AppEditProfileTab).open(hotReloadGuard.tabs.getEditProfileInitArgs(true))
    }, {
      icon: 'qr',
      text: 'QRCode.Title',
      onClick: () => showMyQrCodePopup()
    }, {
      icon: 'logout',
      text: 'EditAccount.Logout',
      danger: true,
      onClick: () => showLogOutPopup()
    }]
  });

  const [searchQuery, setSearchQuery] = createSignal<string | undefined>(undefined);
  const isSearching = () => searchQuery() !== undefined;

  const mainLayer = document.createElement('div');
  mainLayer.classList.add('transition-item', 'settings-layer');

  const searchLayer = document.createElement('div');
  searchLayer.classList.add('transition-item', 'settings-layer', 'settings-search-layer');

  const searchBackBtn = ButtonIcon('left sidebar-close-button', {noRipple: true});

  const inputSearch = new InputSearch({
    placeholder: 'Search',
    oldStyle: true,
    onChange: setSearchQuery,
    onClear: (e, wasEmpty) => wasEmpty && closeSearch(),
    alwaysShowClear: true
  });

  inputSearch.input.addEventListener('keydown', (e) => {
    if(e.key === 'Escape' && !isImeKeyEvent(e)) {
      cancelEvent(e);
      closeSearch();
    }
  });

  let selectLayer: ReturnType<typeof TransitionSlider>;

  const NAVIGATION_TYPE: NavigationItem['type'] = 'settings-search';

  const openSearch = () => {
    if(isSearching()) {
      closeSearch();
      return;
    }

    setSearchQuery('');
    selectLayer(1);
    inputSearch.input.focus();

    if(!appNavigationController.findItemByType(NAVIGATION_TYPE)) {
      appNavigationController.pushItem({
        type: NAVIGATION_TYPE,
        onPop: () => void closeSearch(true)
      });
    }
  };

  const closeSearch = (fromNavigation?: boolean) => {
    if(!isSearching()) return;

    if(!fromNavigation) {
      appNavigationController.removeByType(NAVIGATION_TYPE);
    }

    setSearchQuery(undefined);
    selectLayer(0);
    inputSearch.value = '';
    inputSearch.input.blur();
  };

  attachClickEvent(searchBackBtn, () => closeSearch(), {listenerSetter: tab.listenerSetter});

  // A section can take a request to open, and a second click while it is in
  // flight would open it twice — the list stays clickable, the navigation does not.
  let opening: Promise<void> | undefined;

  const onResultSelect = (item: SettingsSearchItem) => {
    if(opening) return;

    bumpRecentSettingsSearch(item.id);

    if(item.sectionId === ROOT_SECTION_ID) {
      closeSearch();
    }

    const pressedByTouch = isTouchPress();
    opening = openSettingsSearchItem(item, tab)
    .then(() => {
      const history = tab.slider.getHistory();
      const opened = history[history.indexOf(tab) + 1];
      if(pressedByTouch || !(opened instanceof SliderSuperTab)) return;
      // Back from a result goes on with the search, as in tdesktop: what is typed next went into the open chat
      opened.middlewareHelper.get().onDestroy(() => {
        if(isSearching() && lastItem(history) === tab) refocusIfLost(inputSearch.input);
      });
    })
    .catch((err) => console.error('settings search: cannot open', item.id, err))
    .finally(() => {
      opening = undefined;
    });
  };

  onMount(() => {
    tab.container.classList.add('settings-container', 'transition', 'zoom-fade');
    tab.header.append(searchBtn, btnMenu);

    mainLayer.append(tab.header, tab.content);
    tab.container.append(mainLayer, searchLayer);

    selectLayer = TransitionSlider({
      content: tab.container,
      type: 'zoom-fade',
      transitionTime: 150,
      listenerSetter: tab.listenerSetter
    });

    // Tell the slider which layer is showing — without it the first switch has
    // nothing to fade out of and both layers end up visible.
    selectLayer(0, false);
  });

  onCleanup(() => {
    appNavigationController.removeByType(NAVIGATION_TYPE);
    inputSearch.remove();
    // the header outlives the component (it belongs to the tab), so take the
    // buttons back out — otherwise a hot reload leaves a second set behind
    for(const button of [searchBtn, btnMenu]) button.remove();
    tab.container.append(tab.header, tab.content);
    mainLayer.remove();
    searchLayer.remove();
  });

  // a touch device presses on mousedown, whose own focus would go to the button after the field has taken it
  attachClickEvent(searchBtn, openSearch, {listenerSetter: tab.listenerSetter, cancelMouseDown: true});

  const subTabConfigs: SubTabConfig[] = [
    makeSubTabConfig('bell_filled', 'AccountSettings.Notifications', hotReloadGuard.tabs.AppNotificationsTab, tab),
    makeSubTabConfig('data_filled', 'DataSettings', hotReloadGuard.tabs.AppDataAndStorageTab, tab),
    makeSubTabConfig('key_filled', 'AccountSettings.PrivacyAndSecurity', hotReloadGuard.tabs.AppPrivacyAndSecurityTab, tab),
    makeSubTabConfig('general_filled', 'Telegram.GeneralSettingsViewController', hotReloadGuard.tabs.AppGeneralSettingsTab, tab),
    makeSubTabConfig('limit_folders_filled', 'AccountSettings.Filters', hotReloadGuard.tabs.AppChatFoldersTab, tab),
    makeSubTabConfig('reactions_filled', 'StickersName', hotReloadGuard.tabs.AppStickersAndEmojiTab, tab),
    makeSubTabConfig('speaker_filled', 'AccountSettings.SpeakersAndCamera', hotReloadGuard.tabs.AppSpeakersAndCameraTab, tab)
  ];

  const onSubTabClick = (item: SubTabConfig) => async() => {
    const args = item.args ? await item.args : [];
    const subTab = tab.slider.createTab(item.tabConstructor as any);
    subTab.open(...args);

    const getInitArgs = item.getInitArgs;
    if(subTab instanceof SliderSuperTabEventable && getInitArgs) {
      (subTab as SliderSuperTabEventable).eventListener.addEventListener('destroyAfter', (promise) => {
        item.args = promise.then(() => getInitArgs() as any);
      });
    }
  };

  let authorizations: Authorization.authorization[] | undefined;
  let authorizationTTLDays: number | undefined;
  let connectedBot: ConnectedBot.connectedBot | undefined;
  let getAuthorizationsPromise: Promise<AccountAuthorizations.accountAuthorizations> | undefined;
  const [authCount, setAuthCount] = createSignal('');
  const updateAuthCount = () => {
    if(authorizations) {
      setAuthCount('' + (authorizations.length + (connectedBot ? 1 : 0)));
    }
  };

  const getAuthorizations = (overwrite?: boolean) => {
    if(getAuthorizationsPromise && !overwrite) return getAuthorizationsPromise;

    const promise = getAuthorizationsPromise = rootScope.managers.appAccountManager.getAuthorizations()
    .finally(() => {
      if(getAuthorizationsPromise === promise) {
        getAuthorizationsPromise = undefined;
      }
    });

    return promise;
  };

  const updateActiveSessions = (overwrite?: boolean) => {
    return Promise.all([
      getAuthorizations(overwrite),
      rootScope.managers.appBusinessManager.getConnectedBot(overwrite).then((bot) => {
        connectedBot = bot;
      }, () => {})
    ]).then(([auths]) => {
      authorizations = auths.authorizations;
      authorizationTTLDays = auths.authorization_ttl_days;
      updateAuthCount();
    });
  };

  subscribeOn(rootScope)('chat_automation_update', (bot) => {
    connectedBot = bot;
    updateAuthCount();
  });

  updateActiveSessions();

  const onDevicesClick = async() => {
    const managers = bindManagersToSession(rootScope.managers);
    if(!authorizations) {
      await updateActiveSessions();
    }

    try {
      connectedBot = await managers.appBusinessManager.getConnectedBot(true);
      updateAuthCount();
    } catch{
    }

    const subTab = tab.slider.createTab(hotReloadGuard.tabs.AppActiveSessionsTab);
    subTab.eventListener.addEventListener('destroy', () => {
      authorizations = undefined;
      authorizationTTLDays = undefined;
      connectedBot = undefined;
      updateActiveSessions(true);
    }, {once: true});
    subTab.open({authorizations: authorizations || [], connectedBot, ttlDays: authorizationTTLDays});
  };

  const [premiumBlocked, setPremiumBlocked] = createSignal(false);
  promiseCollector.collect(
    Promise.resolve(apiManagerProxy.isPremiumPurchaseBlocked()).then(setPremiumBlocked)
  );

  const stars = useStars();
  const starsTon = useStars(true);

  const [walletAvailable, setWalletAvailable] = createSignal(false);
  promiseCollector.collect(
    Promise.resolve(apiManagerProxy.getAppConfig()).then((appConfig) => {
      setWalletAvailable(isWalletAvailable(appConfig));
    })
  );
  const [walletNew, setWalletNew] = createSignal(false);
  promiseCollector.collect(
    Promise.resolve(rootScope.managers.timeManager.getServerTime()).then((now) => {
      setWalletNew(now < WALLET_NEW_UNTIL);
    }, () => {})
  );
  const [walletBalance, setWalletBalance] = createSignal<ReturnType<typeof splitGrams>>();
  const onWalletStatus = (status: WalletStatus) => {
    const balance = status.state?.balance;
    setWalletBalance(balance !== undefined && bigInt(String(balance)).greater(WALLET_BALANCE_SHOWN_FROM) ? splitGrams(balance) : undefined);
  };
  subscribeOn(rootScope)('wallet_status', onWalletStatus);
  if(isWalletReleased()) rootScope.managers.appWalletManager.getStatus().then(onWalletStatus, () => {});

  const peerProfileElement = renderPeerProfile({
    peerId: rootScope.myId,
    isDialog: false,
    scrollable: tab.scrollable,
    setCollapsedOn: mainLayer,
    onAvatarReady: (promise) => promiseCollector.collect(promise)
  }, SolidJSHotReloadGuardProvider);

  lottieLoader.loadLottieWorkers();

  const [experimentalOn, setExperimentalOn] = createSignal(getKeptFlags().size > 0);
  const openExperimental = () => {
    const experimentalTab = tab.slider.createTab(hotReloadGuard.tabs.AppExperimentalTab);
    experimentalTab.eventListener.addEventListener('close', () => {
      setExperimentalOn(getKeptFlags().size > 0);
    }, {once: true});
    experimentalTab.open(hotReloadGuard.tabs.getExperimentalInitArgs());
  };

  return (
    <>
      <InlinePortal mount={searchLayer}>
        <div class="sidebar-header">
          {searchBackBtn}
          {inputSearch.container}
        </div>
        <div class="sidebar-content">
          <Scrollable>
            <Show when={isSearching()}>
              <SettingsSearchResults query={searchQuery() ?? ''} onSelect={onResultSelect} />
            </Show>
          </Scrollable>
        </div>
      </InlinePortal>
      {peerProfileElement}
      <Show when={walletAvailable()}>
        <Section>
          <Row clickable={() => import('@components/wallet').then(({default: showWalletPopup}) => showWalletPopup())}>
            <Row.Icon icon="gram_filled" />
            <Row.Title
              titleRight={walletBalance() && <>
                {walletBalance()?.whole}
                <span style={{'font-size': 'calc(13em / 17)'}}>{walletBalance()?.fraction}</span>
              </>}
              titleRightSecondary
            >
              {i18n('WalletAttachMoney')}
              <Show when={walletNew()}><span class="row-title-badge">{i18n('New')}</span></Show>
            </Row.Title>
          </Row>
        </Section>
      </Show>
      <Section>
        <div class="profile-buttons">
          <For each={subTabConfigs}>
            {(item) => (
              <Row clickable={onSubTabClick(item)}>
                <Row.Icon icon={item.icon} />
                <Row.Title>{i18n(item.text)}</Row.Title>
              </Row>
            )}
          </For>
          <Row clickable={onDevicesClick}>
            <Row.Icon icon="devices_filled" />
            <Row.Title titleRight={<span>{authCount()}</span>} titleRightSecondary>
              {i18n('Devices')}
            </Row.Title>
          </Row>
          <Row clickable={() => tab.slider.createTab(hotReloadGuard.tabs.AppLanguageTab).open()}>
            <Row.Icon icon="web_filled" />
            <Row.Title titleRight={i18n('LanguageName')} titleRightSecondary>
              {i18n('AccountSettings.Language')}
            </Row.Title>
          </Row>
          <Row clickable={() => tab.slider.createTab(hotReloadGuard.tabs.AppKeyboardShortcutsTab).open()}>
            <Row.Icon icon="keyboard_filled" />
            <Row.Title>{i18n('KeyboardShortcuts.Title')}</Row.Title>
          </Row>
        </div>
      </Section>
      <Show when={!premiumBlocked()}>
        <Section>
          <Row clickable={() => hotReloadGuard.showPremiumPopup()}>
            <Row.Icon icon="premium_badge" />
            <Row.Title>{i18n('Premium.Boarding.Title')}</Row.Title>
          </Row>
          <Row clickable={() => hotReloadGuard.showBusinessPopup()}>
            <Row.Icon icon="business_filled" />
            <Row.Title>{i18n('TelegramBusiness')}</Row.Title>
          </Row>
          <Row clickable={() => hotReloadGuard.showStarsPopup()}>
            <Row.Icon icon="star_circle_filled" />
            <Row.Title titleRight={stars() || undefined} titleRightSecondary>
              {i18n('MenuTelegramStars')}
            </Row.Title>
          </Row>
          <Show when={hasTonTransactions() || String(starsTon()) !== '0'}>
            <Row clickable={() => hotReloadGuard.showStarsPopup({ton: true})}>
              <Row.Icon icon="gram_filled" />
              <Row.Title titleRight={formatNanoton(starsTon())} titleRightSecondary>
                {i18n('MenuTelegramStarsTon')}
              </Row.Title>
            </Row>
          </Show>
          <Row clickable={() => showSendGiftPicker()}>
            <Row.Icon icon="gift_filled" />
            <Row.Title>{i18n('Chat.Menu.SendGift')}</Row.Title>
          </Row>
        </Section>
      </Show>
      <Section>
        <Row clickable={openTelegramFaq}>
          <Row.Icon icon="faq_filled" />
          <Row.Title>{i18n('TelegramFaq')}</Row.Title>
        </Row>
        <Row clickable={() => askQuestion(bindManagersToSession(rootScope.managers))}>
          <Row.Icon icon="message_filled" />
          <Row.Title>{i18n('AskAQuestion')}</Row.Title>
        </Row>
      </Section>
      <button type="button" class={styles.version} onClick={openExperimental}>
        <span class="sr-only">{i18n('Experimental.OpenHint')}</span>
        <span dir="ltr">{getAppVersionText()}</span>
        <Show when={experimentalOn()}>
          <span class={styles.versionOn}>{i18n('Experimental.OnNotice')}</span>
        </Show>
      </button>
    </>
  );
};

export default Settings;
