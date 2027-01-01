import type {Page} from '@playwright/test';
import {EXTRA_STATES, openChatAutomation, openHeaderMenu, openPasscodeEnabled, openTwoStep, setPremiumInTab, tryClose} from './settingsStatesExtra';

/*
 * States inside the Settings sections: row menus, confirmations, sub-screens that need a payload, and screens filled
 * with data the test account lacks. Every payload and stub stays in the tab; a state only opens things, and the walk
 * closes them again without answering a question or saving (`back` in settings.spec.ts).
 */

/** What `run` hands a state's page function, built by settings.spec.ts in the page. */
export type Helpers = {
  slider: any,
  channelId: (matches: (chat: any) => boolean) => Promise<number>,
  tabs: any,
  rootScope: any,
  appImport: (path: string) => Promise<any>,
  sleep: (ms: number) => Promise<void>,
  /** Opens `tabs[name]` over the tab on top, with `args` for its `open`. */
  open: (name: string, ...args: any[]) => Promise<any>,
  /** Runs at cleanup: an override a state put in place goes back before the next one. */
  onCleanup: (fn: () => void | Promise<void>) => void,
  /** A user the test servers know by this username */
  userId: (username: string) => Promise<number>
};

export type Steps = {
  page: Page,
  run: <A, T>(fn: (h: Helpers, arg: A) => T | Promise<T>, arg?: A) => Promise<T>,
  /** Clicks the visible text of a lang key, looked for in popups, then menus, then the tab on top. */
  click: (key: string, nth?: number) => Promise<void>,
  /** Types into the field whose label or placeholder is this key, over what it holds */
  type: (key: string, text: string) => Promise<void>,
  /** Waits for the column, a popup or a menu to stop moving and changing. */
  settle: () => Promise<void>
};

export type State = {
  /** The section it belongs to and what it shows: `<SectionId>.<what>` */
  id: string,
  run: (s: Steps) => Promise<void>,
  /** Custom roots to scan instead of the default Settings column/popup roots */
  roots?: string[]
};

const openFolder = (s: Steps, pick: 'new' | 'chats' | 'shared') => s.run(async(h, pick) => {
  const T = h.tabs.AppEditFolderTab;
  const filters: any[] = await h.rootScope.managers.filtersStorage.getDialogFilters();
  const filter = pick === 'shared' ?
    filters.find((filter) => filter._ === 'dialogFilterChatlist') :
    filters.filter((filter) => filter._ === 'dialogFilter' && filter.id > 1)
    .sort((a, b) => b.include_peers.length + b.pinned_peers.length - a.include_peers.length - a.pinned_peers.length)[0];
  if(pick !== 'new' && !filter) throw new Error(`the account has no ${pick} folder`);
  await h.open('AppEditFolderTab', {...T.getInitArgs(), initFilter: pick === 'new' ? undefined : filter});
}, pick);

const now = () => Math.floor(Date.now() / 1000);

const AUTHORIZATIONS = () => [{
  _: 'authorization',
  pFlags: {current: true},
  hash: '0',
  device_model: 'Chrome 140',
  platform: 'Linux',
  system_version: '',
  api_id: 2496,
  app_name: 'Telegram Web',
  app_version: '2.3 K',
  date_created: now() - 86400 * 30,
  date_active: now(),
  ip: '203.0.113.1',
  country: 'Netherlands',
  region: ''
}, {
  _: 'authorization',
  pFlags: {},
  hash: '1',
  device_model: 'iPhone 16',
  platform: 'iOS',
  system_version: '26.1',
  api_id: 1,
  app_name: 'Telegram iOS',
  app_version: '12.2',
  date_created: now() - 86400 * 90,
  date_active: now() - 3600,
  ip: '203.0.113.2',
  country: 'Germany',
  region: 'Berlin'
}, {
  _: 'authorization',
  pFlags: {password_pending: true, unconfirmed: true},
  hash: '2',
  device_model: 'Pixel 9',
  platform: 'Android',
  system_version: '16',
  api_id: 6,
  app_name: 'Telegram Android',
  app_version: '12.2',
  date_created: now() - 600,
  date_active: now() - 600,
  ip: '198.51.100.7',
  country: 'Brazil',
  region: ''
}];

export const STATES: State[] = [{
  id: 'AppChatAutomationTab.bot',
  run: (s) => openChatAutomation(s, true)
}, {
  id: 'AppChatAutomationTab.expanded',
  run: async(s) => {
    await openChatAutomation(s, true);
    for(const key of ['ManageMessages', 'ManageProfile', 'ManageGifts']) await s.click(`ChatAutomation.${key}`);
  }
}, {
  id: 'AppChatAutomationTab.profileWarning',
  run: async(s) => {
    await openChatAutomation(s, true);
    await s.click('ChatAutomation.ManageProfile');
    await s.click('ChatAutomation.EditUsername');
  }
}, {
  id: 'AppChatAutomationTab.giftsWarning',
  run: async(s) => {
    await openChatAutomation(s, true);
    await s.click('ChatAutomation.ManageGifts');
    await s.click('ChatAutomation.TransferStars');
  }
}, {
  id: 'AppChatAutomationTab.unsaved',
  run: async(s) => {
    await openChatAutomation(s, true);
    await s.click('ChatAutomation.AllExcept');
    await tryClose(s);
  }
}, {
  id: 'AppChatAutomationTab.recipients',
  run: async(s) => {
    await openChatAutomation(s, true);
    await s.click('ChatAutomation.IncludedChats');
  }
}, {
  id: 'AppChatAutomationTab.botNotFound',
  run: async(s) => {
    await openChatAutomation(s, false);
    await s.type('ChatAutomation.BotPlaceholder', 'zq9xnotabotzq9x');
  }
}, {
  id: 'AppEditFolderTab.new',
  run: (s) => openFolder(s, 'new')
}, {
  id: 'AppEditFolderTab.chats',
  run: (s) => openFolder(s, 'chats')
}, {
  id: 'AppEditFolderTab.menu',
  run: async(s) => {
    await openFolder(s, 'chats');
    await openHeaderMenu(s);
  }
}, {
  id: 'AppEditFolderTab.deleteConfirm',
  run: async(s) => {
    await openFolder(s, 'chats');
    await openHeaderMenu(s);
    await s.click('FilterMenuDelete');
  }
}, {
  id: 'AppEditFolderTab.shared',
  run: (s) => openFolder(s, 'shared')
}, {
  id: 'AppIncludedChatsTab.included',
  run: async(s) => {
    await openFolder(s, 'new');
    await s.click('ChatList.Filter.Include.AddChat');
  }
}, {
  id: 'AppIncludedChatsTab.excluded',
  run: async(s) => {
    await openFolder(s, 'new');
    await s.click('FilterRemoveChats');
  }
}, {
  id: 'AppSharedFolderTab.link',
  run: (s) => s.run(async(h) => {
    const filters: any[] = await h.rootScope.managers.filtersStorage.getDialogFilters();
    const filter = filters.find((filter) => filter._ === 'dialogFilterChatlist');
    if(!filter) throw new Error('the account has no shared folder');
    await h.open('AppSharedFolderTab', {
      filter,
      chatlistInvite: {_: 'exportedChatlistInvite', pFlags: {}, title: 'Link', url: 'https://t.me/addlist/AbCdEfGhIjK', peers: []}
    });
  })
}, {
  id: 'AppSharedFolderTab.noChats',
  run: (s) => s.run(async(h) => {
    const filters: any[] = await h.rootScope.managers.filtersStorage.getDialogFilters();
    const filter = filters.find((filter) => filter._ === 'dialogFilterChatlist');
    if(!filter) throw new Error('the account has no shared folder');
    await h.open('AppSharedFolderTab', {filter});
  })
}, {
  id: 'AppPasscodeEnterPasswordTab.first',
  run: (s) => s.run(async(h) => {
    await h.open('AppPasscodeEnterPasswordTab', {onSubmit: () => {}, buttonText: 'PasscodeLock.Next', inputLabel: 'PasscodeLock.EnterAPasscode'}, 'PasscodeLock.EnterANewPasscode');
  })
}, {
  id: 'AppPasscodeEnterPasswordTab.again',
  run: (s) => s.run(async(h) => {
    await h.open('AppPasscodeEnterPasswordTab', {onSubmit: () => {}, buttonText: 'PasscodeLock.SetPasscode', inputLabel: 'PasscodeLock.ReEnterPasscode'}, 'PasscodeLock.ReEnterPasscode');
  })
}, {
  id: 'AppBusinessChatLinksTab.links',
  run: (s) => s.run(async(h) => {
    const T = h.tabs.AppBusinessChatLinksTab;
    const links = [{
      _: 'businessChatLink',
      pFlags: {},
      link: 'https://t.me/m/AbCdEfGh',
      message: 'Hello! I would like to order a cake for Saturday.',
      title: 'Orders',
      views: 128
    }, {
      _: 'businessChatLink',
      pFlags: {},
      link: 'https://t.me/m/IjKlMnOp',
      message: 'Hi, is the shop open today?',
      views: 0
    }];
    await h.open('AppBusinessChatLinksTab', {...T.getInitArgs(), links});
  })
}, {
  id: 'AppBusinessChatLinksTab.menu',
  run: async(s) => {
    await STATE('AppBusinessChatLinksTab.links')!.run(s);
    await s.click('NoClicks');
  }
}, {
  id: 'AppBusinessChatLinksTab.new',
  run: async(s) => {
    await STATE('AppBusinessChatLinksTab.links')!.run(s);
    await s.click('BusinessLinksAdd');
  }
}, {
  id: 'AppBusinessChatLinksTab.rename',
  run: async(s) => {
    await STATE('AppBusinessChatLinksTab.links')!.run(s);
    await s.click('NoClicks');
    await s.click('Rename');
  }
}, {
  id: 'AppBusinessChatLinksTab.edit',
  run: async(s) => {
    await STATE('AppBusinessChatLinksTab.links')!.run(s);
    await s.click('NoClicks');
    await s.click('Edit');
  }
}, {
  id: 'AppBusinessChatLinksTab.delete',
  run: async(s) => {
    await STATE('AppBusinessChatLinksTab.links')!.run(s);
    await s.click('NoClicks');
    await s.click('Delete');
  }
}, {
  id: 'AppTwoStepVerificationTab.set',
  run: (s) => openTwoStep(s, 'AppTwoStepVerificationTab', {plainPassword: 'x'})
}, {
  id: 'AppTwoStepVerificationTab.disableConfirm',
  run: async(s) => {
    await openTwoStep(s, 'AppTwoStepVerificationTab', {plainPassword: 'x'});
    await s.click('TwoStepAuth.RemovePassword');
  }
}, {
  id: 'AppTwoStepVerificationTab.none',
  run: (s) => openTwoStep(s, 'AppTwoStepVerificationTab', {}, false)
}, {
  id: 'AppTwoStepVerificationEnterPasswordTab.first',
  run: (s) => openTwoStep(s, 'AppTwoStepVerificationEnterPasswordTab', {isFirst: true}, false)
}, {
  id: 'AppTwoStepVerificationEnterPasswordTab.current',
  run: (s) => openTwoStep(s, 'AppTwoStepVerificationEnterPasswordTab', {})
}, {
  id: 'AppTwoStepVerificationEnterPasswordTab.forgot',
  run: async(s) => {
    await openTwoStep(s, 'AppTwoStepVerificationEnterPasswordTab', {});
    await s.click('ForgotPassword');
  }
}, {
  id: 'AppTwoStepVerificationEnterPasswordTab.resetPending',
  run: (s) => openTwoStep(s, 'AppTwoStepVerificationEnterPasswordTab', {}, true, {pending_reset_date: now() + 86400 * 6})
}, {
  id: 'AppTwoStepVerificationEnterPasswordTab.resetReady',
  run: (s) => openTwoStep(s, 'AppTwoStepVerificationEnterPasswordTab', {}, true, {pending_reset_date: now() - 60})
}, {
  id: 'AppTwoStepVerificationReEnterPasswordTab',
  run: (s) => openTwoStep(s, 'AppTwoStepVerificationReEnterPasswordTab', {newPassword: 'x'}, false)
}, {
  id: 'AppTwoStepVerificationHintTab',
  run: (s) => openTwoStep(s, 'AppTwoStepVerificationHintTab', {newPassword: 'x'}, false)
}, {
  id: 'AppTwoStepVerificationEmailTab',
  run: (s) => openTwoStep(s, 'AppTwoStepVerificationEmailTab', {newPassword: 'x', hint: ''}, false)
}, {
  id: 'AppTwoStepVerificationEmailTab.skip',
  run: async(s) => {
    await openTwoStep(s, 'AppTwoStepVerificationEmailTab', {newPassword: 'x', hint: ''}, false);
    await s.click('YourEmailSkip');
  }
}, {
  id: 'AppTwoStepVerificationEmailConfirmationTab',
  run: (s) => openTwoStep(s, 'AppTwoStepVerificationEmailConfirmationTab', {email: 'e***@example.com', length: 6})
}, {
  id: 'AppTwoStepVerificationSetTab.password',
  run: (s) => s.run((h) => h.open('AppTwoStepVerificationSetTab', {messageFor: 'password'}))
}, {
  id: 'AppTwoStepVerificationSetTab.email',
  run: (s) => s.run((h) => h.open('AppTwoStepVerificationSetTab', {messageFor: 'email'}))
}, {
  id: 'AppActiveSessionsTab.list',
  run: (s) => s.run(async(h, authorizations) => {
    // * the tab refreshes its list on an update and every minute: the account's own devices and addresses stay out
    const toolbox = (window as any).__langShotsApp;
    await toolbox.stubManager('appAccountManager', 'getAuthorizations', () => ({_: 'account.authorizations', authorization_ttl_days: 180, authorizations}));
    h.onCleanup(() => toolbox.unstubManagers());
    await h.open('AppActiveSessionsTab', {
      authorizations,
      ttlDays: 180,
      connectedBot: {
        _: 'connectedBot',
        bot_id: await h.userId('BotFather'),
        recipients: {_: 'businessBotRecipients', pFlags: {existing_chats: true}, users: [] as number[]},
        rights: {_: 'businessBotRights', pFlags: {reply: true}}
      }
    });
  }, AUTHORIZATIONS())
}, {
  id: 'AppActiveSessionsTab.terminateAll',
  run: async(s) => {
    await STATE('AppActiveSessionsTab.list')!.run(s);
    await s.click('TerminateAllSessions');
  }
}, {
  id: 'AppActiveSessionsTab.rename',
  run: async(s) => {
    await STATE('AppActiveSessionsTab.list')!.run(s);
    await s.click('AuthSessions.RenameDevice');
  }
}, {
  id: 'AppActiveSessionsTab.terminate',
  run: async(s) => {
    await STATE('AppActiveSessionsTab.list')!.run(s);
    await clickText(s, 'iPhone 16', 'right');
    await s.click('Terminate');
  }
}, {
  id: 'AppSessionTab',
  run: (s) => s.run(async(h, authorization) => {
    await h.open('AppSessionTab', {authorization, onTerminate: () => Promise.resolve(false), onSettingsChanged: () => {}});
  }, AUTHORIZATIONS()[1])
}, {
  id: 'AppConnectedBotSessionTab',
  run: (s) => s.run(async(h, date) => {
    await h.open('AppConnectedBotSessionTab', {connectedBot: {
      _: 'connectedBot',
      bot_id: await h.userId('BotFather'),
      date: date - 86400 * 5,
      device: 'Telegram Web K',
      location: 'Amsterdam, Netherlands',
      recipients: {_: 'businessBotRecipients', pFlags: {existing_chats: true}, users: [] as number[]},
      rights: {_: 'businessBotRights', pFlags: {reply: true}}
    }});
  }, now())
}, {
  id: 'AppActiveWebSessionsTab.list',
  run: (s) => s.run(async(h, date) => {
    const botId = await h.userId('BotFather');
    await h.open('AppActiveWebSessionsTab', [{
      _: 'webAuthorization',
      hash: '1',
      bot_id: botId,
      domain: 'example.com',
      browser: 'Chrome',
      platform: 'Linux',
      date_created: date - 86400,
      date_active: date,
      ip: '203.0.113.5',
      region: 'Netherlands'
    }]);
  }, now())
}, {
  id: 'AppActiveWebSessionsTab.terminateAll',
  run: async(s) => {
    await STATE('AppActiveWebSessionsTab.list')!.run(s);
    await s.click('TerminateAllWebSessions');
  }
}, {
  id: 'AppActiveWebSessionsTab.disconnect',
  run: async(s) => {
    await STATE('AppActiveWebSessionsTab.list')!.run(s);
    await clickText(s, 'example.com');
  }
}, {
  id: 'AppPrivacyAndSecurityTab.clearPayments',
  run: async(s) => {
    await s.run((h) => h.open('AppPrivacyAndSecurityTab', h.tabs.AppPrivacyAndSecurityTab.getInitArgs(h.slider.getTab(h.tabs.AppSettingsTab))));
    await s.settle();
    await s.click('PrivacyPaymentsClear');
  }
}, {
  id: 'AppPrivacyAndSecurityTab.clearDrafts',
  run: async(s) => {
    await s.run((h) => h.open('AppPrivacyAndSecurityTab', h.tabs.AppPrivacyAndSecurityTab.getInitArgs(h.slider.getTab(h.tabs.AppSettingsTab))));
    await s.settle();
    await s.click('PrivacyDeleteCloudDrafts');
  }
}, {
  id: 'AppPasskeysTab.list',
  run: (s) => s.run(async(h, date) => {
    await h.open('AppPasskeysTab', {
      passkeys: [{_: 'passkey', id: 'a', name: 'MacBook Pro', date: date - 86400 * 40, last_usage_date: date - 3600}],
      setPasskeys: () => {}
    });
  }, now())
}, {
  id: 'AppPasskeysTab.delete',
  run: async(s) => {
    await STATE('AppPasskeysTab.list')!.run(s);
    await s.click('Privacy.Passkey.LastUsage');
    await s.click('Delete');
  }
}, {
  id: 'AppNotificationExceptionsTab',
  run: (s) => s.run(async(h) => {
    const exceptions = [{peerId: await h.userId('BotFather'), muted: true}];
    await h.open('AppNotificationExceptionsTab', {inputKey: 'inputNotifyUsers', exceptions: () => exceptions});
  })
}, {
  id: 'AppNotificationExceptionsTab.deleteAll',
  run: async(s) => {
    await STATE('AppNotificationExceptionsTab')!.run(s);
    await s.click('NotificationsDeleteAllException');
  }
}, {
  id: 'AppNotificationExceptionsTab.add',
  run: async(s) => {
    await STATE('AppNotificationExceptionsTab')!.run(s);
    await s.click('NotificationsAddAnException');
  }
}, {
  id: 'AppNotificationsTab.reset',
  run: async(s) => {
    await s.run((h) => h.open('AppNotificationsTab'));
    await s.settle();
    await s.click('ResetAllNotifications');
  }
}, {
  id: 'AppBusinessHoursDayTab',
  run: (s) => s.run((h) => h.open('AppBusinessHoursDayTab', {
    dayName: 'Monday',
    periods: [{start: 9 * 60, end: 18 * 60}],
    min: 0,
    max: 24 * 60,
    maxPeriodsCount: 3,
    onSave: () => {}
  }))
}, {
  id: 'AppBusinessHoursDayTab.closedDay',
  run: (s) => s.run((h) => h.open('AppBusinessHoursDayTab', {
    dayName: 'Sunday',
    periods: [],
    min: 0,
    max: 24 * 60,
    maxPeriodsCount: 3,
    onSave: () => {}
  }))
}, {
  id: 'AppBusinessHoursDayTab.picker',
  run: async(s) => {
    await STATE('AppBusinessHoursDayTab')!.run(s);
    await s.click('BusinessHoursDayCloseHour');
  }
}, {
  id: 'AppTimezoneTab',
  run: (s) => s.run(async(h) => {
    const list = await h.rootScope.managers.apiManager.getTimezonesList();
    await h.open('AppTimezoneTab', {timezones: list.timezones || [], selected: 'Europe/Amsterdam', onSelect: () => {}});
  })
}, {
  id: 'AppTimezoneTab.notFound',
  run: async(s) => {
    await STATE('AppTimezoneTab')!.run(s);
    await s.type('Search', 'zq9xzq9x');
  }
}, {
  id: 'AppArchiveSettingsTab',
  run: (s) => s.run((h) => h.open('AppArchiveSettingsTab'))
}, {
  id: 'AppCallsTab',
  run: (s) => s.run((h) => h.open('AppCallsTab'))
}, {
  id: 'AppNewCallTab',
  run: (s) => s.run((h) => h.open('AppNewCallTab'))
}, {
  id: 'AppMyStoriesTab.archive',
  run: (s) => s.run((h) => h.open('AppMyStoriesTab', {...h.tabs.AppMyStoriesTab.getInitArgs(), isArchive: true}))
}, {
  id: 'AppSettingsTab.menu',
  run: async(s) => {
    // * Settings opens with the helpers: alone in a run, this state would find the chat list's menu
    await s.run((): void => undefined);
    await openHeaderMenu(s);
  }
}, {
  id: 'AppBusinessLocationTab.clear',
  run: async(s) => {
    await s.run(async(h) => {
      await h.open('AppBusinessLocationTab', {
        ...h.tabs.AppBusinessLocationTab.getInitArgs(),
        userFull: {business_location: {_: 'businessLocation', address: '123 Main St'}}
      });
    });
    await s.settle();
    await s.click('BusinessLocationClear');
  }
}, {
  id: 'AppBusinessIntroTab.unsaved',
  run: async(s) => {
    await setPremiumInTab(s, true);
    await s.run((h) => h.tabs.openBusinessEditorTab(h.slider, h.tabs.AppBusinessIntroTab));
    await s.settle();
    await s.type('BusinessIntroTitleHint', 'Hello');
    await tryClose(s);
  }
}, {
  id: 'AppMessagesAutoDeleteTab.custom',
  run: async(s) => {
    await s.run(async(h) => h.open('AppMessagesAutoDeleteTab', {period: 0, onSaved: () => {}}));
    await s.settle();
    await s.click('AutoDeleteMessages.SetOtherTime');
  }
}, {
  id: 'AppArchiveSettingsTab.unsaved',
  run: async(s) => {
    await setPremiumInTab(s, true);
    await s.run((h) => h.open('AppArchiveSettingsTab'));
    await s.settle();
    await s.click('ArchiveSettings.NewChats.Action');
    await tryClose(s);
  }
}, {
  id: 'AppCallsTab.menu',
  run: async(s) => {
    await s.run((h) => h.open('AppCallsTab'));
    await s.settle();
    await openHeaderMenu(s);
  }
}, {
  id: 'AppDataAndStorageTab.clearFiles',
  run: async(s) => {
    await s.run((h) => h.open('AppDataAndStorageTab'));
    await s.settle();
    await s.click('StorageQuota.Clear');
  }
}, {
  id: 'AppDataAndStorageTab.clearAll',
  run: async(s) => {
    await s.run((h) => h.open('AppDataAndStorageTab'));
    await s.settle();
    await s.click('StorageQuota.ClearAll');
  }

}, {
  id: 'AppEditProfileTab.usernames',
  run: (s) => openProfileWithUsernames(s)
}, {
  id: 'AppEditProfileTab.activateUsername',
  run: async(s) => {
    await openProfileWithUsernames(s);
    await s.click('UsernameLinkInactive');
  }
}, {
  id: 'AppEditProfileTab.deactivateUsername',
  run: async(s) => {
    await openProfileWithUsernames(s);
    await s.click('UsernameLinkActive');
  }
}, {
  id: 'AppEditProfileTab.usernameTaken',
  run: (s) => typeUsername(s, 'botfather')
}, {
  id: 'AppEditProfileTab.usernameInvalid',
  run: (s) => typeUsername(s, '1q')
}, {
  id: 'AppEditProfileTab.usernameAvailable',
  run: (s) => typeUsername(s, 'sample_available', true)
}, {
  id: 'AppEditProfileTab.personalChannel',
  run: async(s) => {
    await s.run((h) => h.open('AppEditProfileTab', h.tabs.getEditProfileInitArgs(true)));
    await s.settle();
    await s.click('EditProfile.PersonalChannel.Label');
  }
}, {
  id: 'AppPasscodeLockTab.enabled',
  run: (s) => openPasscodeEnabled(s)
}, {
  id: 'AppPasscodeLockTab.autoLock',
  run: async(s) => {
    await openPasscodeEnabled(s);
    await s.click('PasscodeLock.AutoLock');
  }
}, {
  id: 'AppPasscodeLockTab.turnOff',
  run: async(s) => {
    await openPasscodeEnabled(s);
    await s.click('PasscodeLock.TurnOff.Title');
  }
}, {
  id: 'AppMyStoriesTab',
  run: (s) => s.run((h) => h.open('AppMyStoriesTab', h.tabs.AppMyStoriesTab.getInitArgs()))
}, {
  id: 'AppNewChannelTab',
  run: (s) => s.run((h) => h.open('AppNewChannelTab', {}))
}, {
  id: 'AppNewGroupTab',
  run: (s) => s.run((h) => h.open('AppNewGroupTab', {peerIds: []}))
}, {
  id: 'AppNewGroupTab.nearby',
  run: (s) => s.run((h) => h.open('AppNewGroupTab', {peerIds: [], isGeoChat: true}))
}, ...EXTRA_STATES];

/** A row the walk made up, found by its own text: what it opens is only looked at, a confirmation never answered */
async function clickText(s: Steps, text: string, button: 'left' | 'right' = 'left') {
  await s.page.locator('#column-left .sidebar-slider-item.active').getByText(text, {exact: true}).first().click({button});
  await s.settle();
}

/** The profile of the account with collectible usernames beside its own, which the test account has none of */
function openProfileWithUsernames(s: Steps) {
  return s.run(async(h) => {
    const args = h.tabs.getEditProfileInitArgs(true);
    const user = await args.user;
    await h.open('AppEditProfileTab', {...args, user: {
      ...user,
      usernames: [
        {_: 'username', pFlags: {editable: true, active: true}, username: user.username || 'my_name'},
        {_: 'username', pFlags: {active: true}, username: 'collectible'},
        {_: 'username', pFlags: {}, username: 'another_collectible'}
      ]
    }});
  });
}

/** Typing into the username field asks the server whether the name is free: a question, nothing is taken */
async function typeUsername(s: Steps, username: string, available = false) {
  await s.run(async(h, available) => {
    const toolbox = window.__langShotsApp;
    await toolbox!.stubManager('appUsersManager', 'checkUsername', () => available);
    h.onCleanup(() => toolbox!.unstubManagers());
    await h.open('AppEditProfileTab', h.tabs.getEditProfileInitArgs(true));
  }, available);
  await s.settle();
  await s.type('EditProfile.Username.Label', username);
}

function STATE(id: string) {
  return STATES.find((state) => state.id === id);
}
