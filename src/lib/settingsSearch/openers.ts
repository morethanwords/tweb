import {createRoot, createSignal} from 'solid-js';
import noop from '@helpers/noop';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import type SidebarSlider from '@components/slider';
import type SliderSuperTab from '@components/sliderTab';
import type {SliderSuperTabConstructable} from '@components/sliderTab';
import {showSettingsTab} from '@components/openSettingsTab';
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

/** Android's switch, and the choice of a shortcut on a computer */
export const SEND_BY_ENTER_ENTRY = 'AppKeyboardShortcutsTab:General.SendShortcut.Enter';
export const SEND_SHORTCUT_ENTRY = 'AppKeyboardShortcutsTab:KeyboardShortcuts.Action.Send';

export const WALLET_ENTRIES = new Set([
  'AppSettingsTab:WalletAttachMoney'
]);

type SectionCondition = {predicate: () => boolean, onChange?: (listener: () => void) => () => void};
// Use the predicate from the row that opens each tab so search never offers a hidden settings section.
const CONDITIONAL_SECTIONS: {[sectionId: string]: () => Promise<SectionCondition>} = {
  AppSpeechToTextTab: () => import('@lib/dictation/speechAvailability').then((module) => ({
    predicate: module.isOnDeviceSpeechAvailable,
    onChange: module.onSpeechToTextAvailabilityChange
  }))
};

const conditions = new Map<string, {predicate?: () => boolean, promise: Promise<() => boolean>}>();
const [conditionsVersion, setConditionsVersion] = createRoot(() => createSignal(0));
const bumpConditions = () => setConditionsVersion((value) => value + 1);

function loadCondition(sectionId: string) {
  const existing = conditions.get(sectionId);
  if(existing) {
    return existing;
  }

  const promise = CONDITIONAL_SECTIONS[sectionId]()
  .catch((): SectionCondition => ({predicate: () => false}))
  .then(({predicate, onChange}) => {
    condition.predicate = predicate;
    onChange?.(bumpConditions);
    bumpConditions();
    return predicate;
  });
  const condition: {predicate?: () => boolean, promise: Promise<() => boolean>} = {promise};
  conditions.set(sectionId, condition);
  return condition;
}

let allConditions: Promise<void> | undefined;
export function loadSectionConditions() {
  return allConditions ??= Promise.all(Object.keys(CONDITIONAL_SECTIONS).map((sectionId) => loadCondition(sectionId).promise)).then(noop);
}

export function isSectionAvailable(sectionId: string) {
  if(!CONDITIONAL_SECTIONS[sectionId]) return true;
  conditionsVersion();
  return !!loadCondition(sectionId).predicate?.();
}

async function whenSectionAvailable(sectionId: string) {
  if(!CONDITIONAL_SECTIONS[sectionId]) return true;
  return (await loadCondition(sectionId).promise)();
}

type SectionOpener = (slider: SidebarSlider, middleware?: Middleware) => Promise<SliderSuperTab | undefined> | SliderSuperTab | undefined;

const getConstructor = (sectionId: string) => {
  return (hotReloadGuard.tabs as any)[sectionId] as SliderSuperTabConstructable & {getInitArgs?: (...args: any[]) => any};
};

const findCopyUnder = (slider: SidebarSlider, ctor: SliderSuperTabConstructable, fromTab: SliderSuperTab | undefined) => {
  if(!fromTab) return;
  const history = slider.getHistory();
  const fromIndex = history.indexOf(fromTab);
  if(fromIndex === -1) return;
  return history.slice(0, fromIndex).find((tab): tab is SliderSuperTab => typeof tab !== 'number' && tab instanceof ctor);
};

/**
 * Creates the tab and opens it — unless the navigation was abandoned while its
 * payload was loading, in which case there is nothing left to open it over.
 */
const openTab = async(
  slider: SidebarSlider,
  ctor: SliderSuperTabConstructable,
  middleware: Middleware | undefined,
  ...args: any[]
) => {
  if(middleware && !middleware()) {
    return;
  }

  if(!args.length) {
    return showSettingsTab(slider, ctor, middleware);
  }

  return openGuardedTab(slider, ctor, middleware, args);
};

const openGuardedTab = async(
  slider: SidebarSlider,
  ctor: SliderSuperTabConstructable,
  middleware: Middleware | undefined,
  args: any[]
) => {
  const tab = slider.createTab(ctor);
  if(middleware) tab.openMiddleware = middleware;
  await (tab as any).open(...args);
  return middleware && !middleware() ? undefined : tab;
};

const replacing: WeakMap<SliderSuperTab, Promise<SliderSuperTab | undefined>> = new WeakMap();

const replaceCopyUnder = (
  slider: SidebarSlider,
  ctor: SliderSuperTabConstructable,
  under: SliderSuperTab,
  middleware?: Middleware
) => {
  const pending = replacing.get(under);
  if(pending) return pending;
  const replacement = openGuardedTab(slider, ctor, middleware, []).then((tab) => {
    if(tab && slider.getHistory().includes(tab)) slider.removeTabFromHistory(under);
    return tab;
  });
  replacing.set(under, replacement);
  return forgetSettledRequest(replacing, under, replacement);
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
    let connectedBot: ConnectedBot.connectedBot | undefined;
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
    let connectedBot: ConnectedBot.connectedBot | undefined;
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
  fromTab?: SliderSuperTab,
  middleware?: Middleware
): Promise<SliderSuperTab | undefined> {
  if(!(await whenSectionAvailable(sectionId)) || (middleware && !middleware())) {
    return;
  }

  const opener = SECTION_OPENERS[sectionId];
  if(opener) {
    return await opener(slider, middleware);
  }

  const ctor = getConstructor(sectionId);
  const args = ctor.getInitArgs ? [await ctor.getInitArgs(fromTab)] : [];
  // a copy open UNDER the screen the search lives in is not brought back: that would close the search's own screen; the new one takes its place
  const under = !args.length && findCopyUnder(slider, ctor, fromTab);
  if(under && !(middleware && !middleware())) {
    const tab = await replaceCopyUnder(slider, ctor, under, middleware);
    return middleware && !middleware() ? undefined : tab;
  }

  return openTab(slider, ctor, middleware, ...args);
}
