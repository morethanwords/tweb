import noop from '@helpers/noop';
import type SidebarSlider from '@components/slider';
import type SliderSuperTab from '@components/sliderTab';
import type {SliderSuperTabConstructable} from '@components/sliderTab';
import rootScope from '@lib/rootScope';
import type {Middleware} from '@helpers/middleware';
import type {ConnectedBot} from '@layer';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

/** Sections the search cannot open on its own: they need state their opener hands them. They and everything below are dropped from the index; the row leading into them lives in the parent. */
export const NON_NAVIGABLE_SECTIONS = new Set([
  'AppTwoStepVerificationEnterPasswordTab',
  'AppTwoStepVerificationReEnterPasswordTab',
  'AppTwoStepVerificationHintTab',
  'AppTwoStepVerificationEmailTab',
  'AppTwoStepVerificationEmailConfirmationTab',
  'AppTwoStepVerificationSetTab',
  'AppPasscodeEnterPasswordTab',
  'AppSessionTab',
  'AppConnectedBotSessionTab',
  'AppEditFolderTab',
  // its list is a store owned by the Privacy tab
  'AppPasskeysTab',
  'AppIncludedChatsTab',
  'AppSharedFolderTab',
  'AppAddMembersTab',
  'AppChangeLoginEmailTab',
  // one weekday of the business-hours schedule, and the zone picker it hands its choice back to
  'AppBusinessHoursDayTab',
  'AppTimezoneTab',
  // the debugging tools under the version line, kept out of the way like every client's debug menu
  'AppExperimentalTab',
  // one chat type's exceptions, whose list the Notifications tab keeps
  'AppNotificationExceptionsTab'
]);

/** Rows a tab renders only with the a11y layer (`?a11y=1`); the extractor indexes them either way. */
export const A11Y_ONLY_ENTRIES = new Set([
  'AppGeneralSettingsTab:GeneralSettings.IncreaseContrast'
]);

export const WALLET_ENTRIES = new Set([
  'AppSettingsTab:WalletAttachMoney'
]);

type SectionOpener = (slider: SidebarSlider, middleware?: Middleware) => Promise<SliderSuperTab> | SliderSuperTab;

const getConstructor = (sectionId: string) => {
  return (hotReloadGuard.tabs as any)[sectionId] as SliderSuperTabConstructable & {getInitArgs?: (...args: any[]) => any};
};

const openTab = async(
  slider: SidebarSlider,
  ctor: SliderSuperTabConstructable,
  middleware: Middleware,
  ...args: any[]
) => {
  if(middleware && !middleware()) {
    return;
  }

  const tab = slider.createTab(ctor);
  await (tab as any).open(...args);
  return tab;
};

const SECTION_OPENERS: {[sectionId: string]: SectionOpener} = {
  AppPrivacyLastSeenTab: async(slider, middleware) => {
    const settings = await rootScope.managers.appPrivacyManager.getGlobalPrivacySettings();
    return openTab(slider, hotReloadGuard.tabs.AppPrivacyLastSeenTab, middleware, settings);
  },
  AppPrivacyGiftsTab: async(slider, middleware) => {
    const settings = await rootScope.managers.appPrivacyManager.getGlobalPrivacySettings();
    return openTab(slider, hotReloadGuard.tabs.AppPrivacyGiftsTab, middleware, settings);
  },
  AppActiveSessionsTab: async(slider, middleware) => {
    const managers = bindManagersToSession(rootScope.managers);
    const authorizations = await managers.appAccountManager.getAuthorizations();

    // The bot row is optional. Its lookup must not keep the sessions list closed.
    let connectedBot: ConnectedBot.connectedBot;
    try {
      connectedBot = await managers.appBusinessManager.getConnectedBot();
    } catch{}

    return openTab(slider, hotReloadGuard.tabs.AppActiveSessionsTab, middleware, {
      authorizations: authorizations.authorizations,
      connectedBot,
      ttlDays: authorizations.authorization_ttl_days
    });
  },
  AppBlockedUsersTab: async(slider, middleware) => {
    const {peerIds} = await rootScope.managers.appUsersManager.getBlocked();
    return openTab(slider, hotReloadGuard.tabs.AppBlockedUsersTab, middleware, {peerIds});
  },
  AppChatAutomationTab: async(slider, middleware) => {
    let connectedBot: ConnectedBot.connectedBot;
    try {
      connectedBot = await rootScope.managers.appBusinessManager.getConnectedBot();
    } catch{}

    return openTab(slider, hotReloadGuard.tabs.AppChatAutomationTab, middleware, {connectedBot});
  },
  AppPrivacyMessagesTab: (slider, middleware) => {
    return openTab(slider, hotReloadGuard.tabs.AppPrivacyMessagesTab, middleware, {onSaved: () => {}});
  },
  AppBusinessHoursTab: (slider) => hotReloadGuard.tabs.openBusinessEditorTab(slider, hotReloadGuard.tabs.AppBusinessHoursTab),
  AppBusinessLocationTab: (slider) => hotReloadGuard.tabs.openBusinessEditorTab(slider, hotReloadGuard.tabs.AppBusinessLocationTab),
  AppBusinessChatLinksTab: (slider) => hotReloadGuard.tabs.openBusinessEditorTab(slider, hotReloadGuard.tabs.AppBusinessChatLinksTab),
  AppBusinessIntroTab: (slider) => hotReloadGuard.tabs.openBusinessEditorTab(slider, hotReloadGuard.tabs.AppBusinessIntroTab),
  AppPasscodeLockTab: (slider) => hotReloadGuard.tabs.AppPasscodeLockTab.openChecked(slider),
  AppTwoStepVerificationTab: async(slider, middleware) => {
    const state = await rootScope.managers.passwordManager.getState();
    if(middleware && !middleware()) {
      return;
    }

    return hotReloadGuard.tabs.AppTwoStepVerificationTab.openChecked(slider, state);
  },
  AppActiveWebSessionsTab: async(slider, middleware) => {
    const authorizations = await rootScope.managers.appSeamlessLoginManager.getWebAuthorizations();
    return openTab(slider, hotReloadGuard.tabs.AppActiveWebSessionsTab, middleware, authorizations);
  },
  AppEditProfileTab: (slider, middleware) => {
    return openTab(slider, hotReloadGuard.tabs.AppEditProfileTab, middleware, hotReloadGuard.tabs.getEditProfileInitArgs(true));
  },
  AppMessagesAutoDeleteTab: async(slider, middleware) => {
    const period = await rootScope.managers.appPrivacyManager.getDefaultAutoDeletePeriod();
    return openTab(slider, hotReloadGuard.tabs.AppMessagesAutoDeleteTab, middleware, {period, onSaved: noop});
  }
};

/** Resolves with nothing when `middleware` says the navigation was abandoned while the payload loaded. `fromTab` is the tab we descend from: its `getInitArgs` prefetches through its managers. */
export async function openSectionTab(
  sectionId: string,
  slider: SidebarSlider,
  fromTab: SliderSuperTab,
  middleware?: Middleware
): Promise<SliderSuperTab> {
  const opener = SECTION_OPENERS[sectionId];
  if(opener) {
    return await opener(slider, middleware);
  }

  const ctor = getConstructor(sectionId);
  const args = ctor.getInitArgs ? [await ctor.getInitArgs(fromTab)] : [];
  return openTab(slider, ctor, middleware, ...args);
}
