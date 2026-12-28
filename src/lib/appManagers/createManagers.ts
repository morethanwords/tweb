import {PasswordManager} from '@appManagers/passwordManager';
import {ReferencesStorage} from '@lib/storages/references';
import DialogsStorage from '@lib/storages/dialogs';
import FiltersStorage from '@lib/storages/filters';
import {ApiUpdatesManager} from '@appManagers/apiUpdatesManager';
import {AppAvatarsManager} from '@appManagers/appAvatarsManager';
import {AppCallsManager} from '@appManagers/appCallsManager';
import {AppChatsManager} from '@appManagers/appChatsManager';
import {AppCommunitiesManager} from '@appManagers/appCommunitiesManager';
import {AppDocsManager} from '@appManagers/appDocsManager';
import {AppDraftsManager} from '@appManagers/appDraftsManager';
import {AppEmojiManager} from '@appManagers/appEmojiManager';
import {AppGroupCallsManager} from '@appManagers/appGroupCallsManager';
import AppGroupCallMessagesManager from '@appManagers/appGroupCallMessagesManager';
import {AppInlineBotsManager} from '@appManagers/appInlineBotsManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppNotificationsManager} from '@appManagers/appNotificationsManager';
import {AppPeersManager} from '@appManagers/appPeersManager';
import {AppPhotosManager} from '@appManagers/appPhotosManager';
import {AppPollsManager} from '@appManagers/appPollsManager';
import {AppPrivacyManager} from '@appManagers/appPrivacyManager';
import {AppProfileManager} from '@appManagers/appProfileManager';
import {AppReactionsManager} from '@appManagers/appReactionsManager';
import {AppStickersManager} from '@appManagers/appStickersManager';
import {AppUsersManager} from '@appManagers/appUsersManager';
import {AppWebPagesManager} from '@appManagers/appWebPagesManager';
import {AppLangPackManager} from '@appManagers/appLangPackManager';
import {ApiFileManager} from '@appManagers/apiFileManager';
import {ApiManager} from '@appManagers/apiManager';
import ctx from '@environment/ctx';
import PeersStorage from '@lib/storages/peers';
import ThumbsStorage from '@lib/storages/thumbs';
import {NetworkerFactory} from '@appManagers/networkerFactory';
import rootScope, {RootScope} from '@lib/rootScope';
import {Authorizer} from '@lib/mtproto/authorizer';
import {DcConfigurator} from '@lib/mtproto/dcConfigurator';
import {TimeManager} from '@lib/mtproto/timeManager';
import {AppStoragesManager} from '@appManagers/appStoragesManager';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import AppStateManager from '@appManagers/appStateManager';
import filterUnique from '@helpers/array/filterUnique';
import AppWebDocsManager from '@appManagers/appWebDocsManager';
import AppPaymentsManager from '@appManagers/appPaymentsManager';
import AppAttachMenuBotsManager from '@appManagers/appAttachMenuBotsManager';
import AppSeamlessLoginManager from '@appManagers/appSeamlessLoginManager';
import AppThemesManager from '@appManagers/appThemesManager';
import AppUsernamesManager from '@appManagers/appUsernamesManager';
import AppChatInvitesManager from '@appManagers/appChatInvitesManager';
import AppStoriesManager from '@appManagers/appStoriesManager';
import AppBotsManager from '@appManagers/appBotsManager';
import AppWidgetsManager from '@appManagers/appWidgetsManager';
import AppBoostsManager from '@appManagers/appBoostsManager';
import AppStatisticsManager from '@appManagers/appStatisticsManager';
import AppBusinessManager from '@appManagers/appBusinessManager';
import AppTranslationsManager from '@appManagers/appTranslationsManager';
import AppNewsManager from '@appManagers/appNewsManager';
import AppGifsManager from '@appManagers/appGifsManager';
import {ActiveAccountNumber} from '@lib/accounts/types';
import {AppManager} from '@appManagers/manager';
import AppGiftsManager from '@appManagers/appGiftsManager';
import AppSavedMusicManager from '@appManagers/appSavedMusicManager';
import AppRingtonesManager from '@appManagers/appRingtonesManager';
import AppGamesManager from '@appManagers/appGamesManager';
import MonoforumDialogsStorage from '@lib/storages/monoforumDialogs';
import AppPromoManager from '@appManagers/appPromoManager';
import AppAccountManager from '@appManagers/appAccountManager';
import {AiTonesManager} from '@lib/appManagers/aiTonesManager';
import AppTranscriptionModelsManager from '@appManagers/appTranscriptionModelsManager';
import AppWalletManager from '@appManagers/appWalletManager';

export function constructManagers(
  appStoragesManager: AppStoragesManager,
  stateManager: AppStateManager,
  accountNumber: ActiveAccountNumber
) {
  const dcConfigurator = new DcConfigurator;
  const timeManager = new TimeManager;
  const authorizer = new Authorizer({
    timeManager,
    dcConfigurator
  });

  const managers = {
    appPeersManager: new AppPeersManager,
    appChatsManager: new AppChatsManager,
    appCommunitiesManager: new AppCommunitiesManager,
    appDocsManager: new AppDocsManager,
    appPhotosManager: new AppPhotosManager,
    appPollsManager: new AppPollsManager,
    appUsersManager: new AppUsersManager,
    appWebPagesManager: new AppWebPagesManager,
    appDraftsManager: new AppDraftsManager,
    appProfileManager: new AppProfileManager,
    appNotificationsManager: new AppNotificationsManager,
    apiUpdatesManager: new ApiUpdatesManager,
    appAvatarsManager: new AppAvatarsManager,
    appGroupCallsManager: new AppGroupCallsManager,
    appGroupCallMessagesManager: new AppGroupCallMessagesManager,
    appCallsManager: new AppCallsManager,
    appReactionsManager: new AppReactionsManager,
    appMessagesManager: new AppMessagesManager,
    appMessagesIdsManager: new AppMessagesIdsManager,
    appPrivacyManager: new AppPrivacyManager,
    appInlineBotsManager: new AppInlineBotsManager,
    appStickersManager: new AppStickersManager,
    appLangPackManager: new AppLangPackManager,
    referencesStorage: new ReferencesStorage,
    appEmojiManager: new AppEmojiManager,
    filtersStorage: new FiltersStorage,
    dialogsStorage: new DialogsStorage,
    apiManager: new ApiManager,
    cryptoWorker: cryptoMessagePort,
    passwordManager: new PasswordManager,
    apiFileManager: new ApiFileManager,
    peersStorage: new PeersStorage,
    thumbsStorage: new ThumbsStorage,
    networkerFactory: new NetworkerFactory,
    rootScope: new RootScope,
    authorizer,
    dcConfigurator,
    timeManager,
    appStoragesManager: appStoragesManager,
    appStateManager: stateManager,
    appWebDocsManager: new AppWebDocsManager,
    appPaymentsManager: new AppPaymentsManager,
    appAttachMenuBotsManager: new AppAttachMenuBotsManager,
    appSeamlessLoginManager: new AppSeamlessLoginManager,
    appThemesManager: new AppThemesManager,
    appUsernamesManager: new AppUsernamesManager,
    appChatInvitesManager: new AppChatInvitesManager,
    appStoriesManager: new AppStoriesManager,
    appBotsManager: new AppBotsManager,
    appWidgetsManager: new AppWidgetsManager,
    appBoostsManager: new AppBoostsManager,
    appStatisticsManager: new AppStatisticsManager,
    appBusinessManager: new AppBusinessManager,
    appTranslationsManager: new AppTranslationsManager,
    appNewsManager: new AppNewsManager,
    appGifsManager: new AppGifsManager,
    appGiftsManager: new AppGiftsManager,
    appSavedMusicManager: new AppSavedMusicManager,
    appRingtonesManager: new AppRingtonesManager,
    appGamesManager: new AppGamesManager,
    monoforumDialogsStorage: new MonoforumDialogsStorage,
    appPromoManager: new AppPromoManager,
    appAccountManager: new AppAccountManager,
    aiTonesManager: new AiTonesManager,
    appTranscriptionModelsManager: new AppTranscriptionModelsManager,
    appWalletManager: new AppWalletManager
  };

  type T = typeof managers;

  for(const name in managers) {
    const manager = managers[name as keyof T] as AppManager;
    if(!manager) {
      continue;
    }

    if(manager.setManagersAndAccountNumber) {
      manager.setManagersAndAccountNumber(managers as any, accountNumber);
      delete (manager as Partial<AppManager>).setManagersAndAccountNumber;
    }

    // @ts-ignore
    ctx[name] = manager;
  }

  Object.assign(managers.rootScope, {managers});

  return managers;
}

export type Managers = ReturnType<typeof constructManagers>;

export function startManagers(managers: Managers, userId: UserId | undefined) {
  type T = Managers;
  const promises: Array<Promise<(() => void) | void> | void>[] = [];
  let names = Object.keys(managers) as (keyof T)[];
  names.unshift(
    'appCommunitiesManager',
    'appUsersManager',
    'appChatsManager',
    'appNotificationsManager',
    'appMessagesManager',
    'dialogsStorage'
  );
  names = filterUnique(names);
  for(const name of names) {
    const manager = managers[name];
    if((manager as any)?.after) {
      const result = (manager as any).after();
      promises.push(result);
    }
  }

  if(userId) {
    managers.apiManager.setUserAuth(userId);
  }

  return Promise.all(promises).then(() => {
    managers.rootScope.dispatchEventSingle('managers_ready');
    return managers;
  });
}

export default function createManagers(
  appStoragesManager: AppStoragesManager,
  stateManager: AppStateManager,
  accountNumber: ActiveAccountNumber,
  userId: UserId | undefined
) {
  return startManagers(constructManagers(appStoragesManager, stateManager, accountNumber), userId);
}
