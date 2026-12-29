import {AccountDatabase} from '@config/databases/state';
import {TelegramWebViewSendEventMap} from '@types';
import AppStorage from '@lib/storage';
import createSerializedQueue from '@helpers/createSerializedQueue';
import {AppManager} from '@appManagers/manager';
import {BotPreviewMedia, TextWithEntities, User, UsersUsers} from '@layer';
import type {ReferenceContext} from '@lib/storages/references';
import {getFloodWaitTime} from './utils/getFloodWaitTime';
import getBotUsernameError, {BotUsernameError} from '@appManagers/utils/users/getBotUsernameError';

type InternalWebAppStorageKey = 'locationPermission' | 'deviceStorageUsed' | 'cameraPermission' | 'microphonePermission';

// a mini app's camera and microphone access, decided per bot like its location: absent until asked
export type BotMediaAccess = {camera?: boolean, microphone?: boolean};
// * what the user decided a bot may have in the frame of its mini apps
export type BotFrameAccess = BotMediaAccess & {geolocation?: boolean};

// a Mini App's DeviceStorage holds up to 5 MB, in any number of keys (tdesktop's inline_bot_storage, Android's
// BotStorage): the 10 keys are SecureStorage's
const DEVICE_STORAGE_QUOTA_SIZE = 5 * 1024 * 1024;

type CreateManagedBotArgs = {
  managerId: PeerId;
  botName: string;
  username: string;
};

export type CheckUsernameResult = 'available' | BotUsernameError | 'error';

type CreateManagedBotResult = {
  status: 'created';
  user: User.user;
} | {
  status: 'wait';
  waitTime: number;
} | {
  status: 'username';
  error: BotUsernameError;
} | {
  status: 'error';
};

export default class AppBotsManager extends AppManager {
  private webAppStorage: AppStorage<Record<string, string>, AccountDatabase>;
  // how many similar bots come depends on Premium, so they go with it
  private recommendations: Map<BotId, MaybePromise<UsersUsers>> = new Map();
  private recommendationsGeneration = 0;
  private previewMedias: Map<BotId, MaybePromise<BotPreviewMedia[]>> = new Map();
  // device storage changes one at a time, in the order the apps asked: each reads the quota the one before it left
  private deviceStorageChanges = createSerializedQueue();

  protected after() {
    // from the start, as it is the account's: turning the passcode on, off or changing it takes every store made by then
    this.webAppStorage = this.appStoragesManager.getBotStore('webapp');
    this.rootScope.addEventListener('premium_toggle', () => {
      ++this.recommendationsGeneration;
      this.recommendations.clear();
    });
  }

  private getCached<T>(cache: Map<BotId, MaybePromise<T>>, botId: BotId, request: () => Promise<T>, overwrite?: boolean) {
    const cached = !overwrite && cache.get(botId);
    if(cached) {
      return cached;
    }

    const promise = request();
    cache.set(botId, promise);
    promise.then((result) => {
      if(cache.get(botId) === promise) {
        cache.set(botId, result);
      }
    }, () => {
      if(cache.get(botId) === promise) {
        cache.delete(botId);
      }
    });

    return promise;
  }

  public getBotRecommendations(botId: BotId) {
    const generation = this.recommendationsGeneration;
    return this.getCached(this.recommendations, botId, () => this.apiManager.invokeApiSingleProcess({
      method: 'bots.getBotRecommendations',
      params: {
        bot: this.appUsersManager.getUserInput(botId)
      },
      // asked after a Premium toggle, it never joins one asked before it; that one's answer is not kept (getCached)
      options: {cacheKey: botId + '_' + generation},
      processResult: (usersUsers) => {
        this.appUsersManager.saveApiUsers(usersUsers.users);
        return usersUsers;
      }
    }));
  }

  public getPreviewMedias(botId: BotId, overwrite?: boolean) {
    return this.getCached(this.previewMedias, botId, () => this.apiManager.invokeApiSingleProcess({
      method: 'bots.getPreviewMedias',
      params: {
        bot: this.appUsersManager.getUserInput(botId)
      },
      processResult: (previews) => {
        const context: ReferenceContext = {type: 'botPreview', botId};
        previews.forEach((preview) => {
          this.appMessagesManager.saveMessageMedia(preview, 'media', context);
        });

        return previews;
      }
    }), overwrite);
  }

  public canSendMessage(botId: BotId) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'bots.canSendMessage',
      params: {
        bot: this.appUsersManager.getUserInput(botId)
      }
    });
  }

  public allowSendMessage(botId: BotId) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'bots.allowSendMessage',
      params: {
        bot: this.appUsersManager.getUserInput(botId)
      },
      processResult: (updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates);
      }
    });
  }

  public checkDownloadFileParams(botId: BotId, fileName: string, url: string) {
    return this.apiManager.invokeApiSingle('bots.checkDownloadFileParams', {
      bot: this.appUsersManager.getUserInput(botId),
      file_name: fileName,
      url
    });
  }

  public async getAdminedBots() {
    const users = await this.apiManager.invokeApi('bots.getAdminedBots');
    this.appUsersManager.saveApiUsers(users);
    return users;
  }

  public toggleEmojiStatusPermission(botId: BotId, enabled: boolean) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'bots.toggleUserEmojiStatusPermission',
      params: {
        bot: this.appUsersManager.getUserInput(botId),
        enabled
      },
      processResult: (ok) => {
        this.appProfileManager.refreshFullPeerIfNeeded(botId.toPeerId());
      }
    });
  }

  // once it is the slot's user's for `userId`, the user the managers acted for as it was asked
  // (AppStoragesManager.settleBotStore): while it is not, reads find nothing and writes fail
  private async getWebAppStorage(userId?: PeerId) {
    await this.appStoragesManager.assertBotStoreSettled('webapp', userId);
    return this.webAppStorage;
  }

  private readBotStorage(botId: BotId, scope: 'internal' | 'device', key: string, userId?: PeerId) {
    return this.getWebAppStorage(userId).then((storage) => storage.get(`${botId.toString()}:${scope}:${key}`), (): undefined => undefined);
  }

  public readBotInternalStorage(botId: BotId, key: InternalWebAppStorageKey, userId?: PeerId) {
    return this.readBotStorage(botId, 'internal', key, userId);
  }

  public readBotDeviceStorage(botId: BotId, key: string, userId?: PeerId) {
    return this.readBotStorage(botId, 'device', key, userId);
  }

  private async writeBotStorage(botId: BotId, scope: 'internal' | 'device', key: string, value: string, userId?: PeerId): Promise<void> {
    await (await this.getWebAppStorage(userId)).set({[`${botId.toString()}:${scope}:${key}`]: value});
  }

  public async deleteBotStorage(botId: BotId, scope: 'internal' | 'device', key: string, userId?: PeerId) {
    await (await this.getWebAppStorage(userId)).delete(`${botId.toString()}:${scope}:${key}`);
  }

  public writeBotInternalStorage(botId: BotId, key: InternalWebAppStorageKey, value: string, userId?: PeerId) {
    return this.writeBotStorage(botId, 'internal', key, value, userId);
  }

  public async getBotFrameAccess(botId: BotId): Promise<BotFrameAccess> {
    const [camera, microphone, geolocation] = await Promise.all([
      this.readBotInternalStorage(botId, 'cameraPermission'),
      this.readBotInternalStorage(botId, 'microphonePermission'),
      this.readBotInternalStorage(botId, 'locationPermission')
    ]);
    return {
      camera: camera == null ? undefined : camera === 'true',
      microphone: microphone == null ? undefined : microphone === 'true',
      geolocation: geolocation == null ? undefined : geolocation === 'true'
    };
  }

  // an open mini app of the bot follows the change (the profile's switches, another tab's answer)
  public async setBotFrameAccess(botId: BotId, access: BotFrameAccess) {
    await Promise.all([
      access.camera !== undefined && this.writeBotInternalStorage(botId, 'cameraPermission', String(access.camera)),
      access.microphone !== undefined && this.writeBotInternalStorage(botId, 'microphonePermission', String(access.microphone)),
      access.geolocation !== undefined && this.writeBotInternalStorage(botId, 'locationPermission', String(access.geolocation))
    ]);
    this.rootScope.dispatchEvent('bot_frame_access', {botId, access: await this.getBotFrameAccess(botId)});
  }

  // a change is of the store of the user the managers act for as it is asked, all through: one signed in to the slot
  // through them meanwhile (AppStoragesManager.getBotStoresUser) has it fail
  public writeBotDeviceStorage(botId: BotId, key: string, value: string | null) {
    const userId = this.appStoragesManager.getBotStoresUser();
    return this.deviceStorageChanges.enqueue(() => this.changeBotDeviceStorage(botId, key, value, userId));
  }

  private async changeBotDeviceStorage(botId: BotId, key: string, value: string | null, userId: PeerId): Promise<TelegramWebViewSendEventMap['device_storage_failed']['error'] | null> {
    if(typeof key !== 'string') return 'KEY_INVALID';
    if(typeof value !== 'string' && value !== null) return 'VALUE_INVALID';
    // what it keeps is not read then: a key it has would be taken for one it has not
    if(!await this.appStoragesManager.settleBotStore('webapp', userId)) return 'UNKNOWN_ERROR';

    const oldValue = await this.readBotDeviceStorage(botId, key, userId);
    if(oldValue === value) return null;

    const existed = !!oldValue;
    if(!existed && !value) return null;

    const prevQuota = Number((await this.readBotInternalStorage(botId, 'deviceStorageUsed', userId)) ?? '0');
    const oldItemQuota = oldValue ? key.length + oldValue.length : 0;
    const newQuota = prevQuota - oldItemQuota + (value ? key.length + value.length : 0);

    if(newQuota > DEVICE_STORAGE_QUOTA_SIZE) {
      return 'QUOTA_EXCEEDED';
    }

    try {
      if(value) {
        await this.writeBotStorage(botId, 'device', key, value, userId);
      } else {
        await this.deleteBotStorage(botId, 'device', key, userId);
      }
      await this.writeBotInternalStorage(botId, 'deviceStorageUsed', newQuota.toString(), userId);
    } catch(err) {
      return 'UNKNOWN_ERROR';
    }
    return null
  }

  public clearBotDeviceStorage(botId: BotId) {
    const userId = this.appStoragesManager.getBotStoresUser();
    return this.deviceStorageChanges.enqueue(() => this.emptyBotDeviceStorage(botId, userId));
  }

  private async emptyBotDeviceStorage(botId: BotId, userId: PeerId) {
    const prefix = `${botId.toString()}:device:`;
    const storage = await this.getWebAppStorage(userId);
    const keys = await storage.getAllKeys()

    const keysToDelete = keys.filter(key => typeof key === 'string' && key.startsWith(prefix)) as string[];
    await Promise.all(keysToDelete.map(key => storage.delete(key)));
    await this.writeBotInternalStorage(botId, 'deviceStorageUsed', '0', userId);
  }

  public async getPreparedMessage(botId: BotId, messageId: string) {
    const res = await this.apiManager.invokeApiSingleProcess({
      method: 'messages.getPreparedInlineMessage',
      params: {
        bot: this.appUsersManager.getUserInput(botId),
        id: messageId
      }
    });

    this.appUsersManager.saveApiUsers(res.users);

    const {send_message: sendMessage} = res.result;
    if(sendMessage._ === 'botInlineMessageRichMessage') {
      sendMessage.rich_message = this.appMessagesManager.processRichMessage(sendMessage.rich_message);
    }

    if(res.result._ === 'botInlineMediaResult') {
      if(res.result.document) {
        this.appDocsManager.saveDoc(res.result.document);
      }

      if(res.result.photo) {
        this.appPhotosManager.savePhoto(res.result.photo);
      }
    }

    return res;
  }

  public async createManagedBot({managerId, botName, username}: CreateManagedBotArgs): Promise<CreateManagedBotResult> {
    try {
      const user = await this.apiManager.invokeApi('bots.createBot', {
        manager_id: this.appUsersManager.getUserInput(managerId.toUserId()),
        name: botName,
        username: username
      });

      if(user._ === 'userEmpty') return {status: 'error'};

      this.appUsersManager.saveApiUser(user);

      return {status: 'created', user};
    } catch(e) {
      const error = e as ApiError;

      const waitTimeResult = getFloodWaitTime(error);

      if(waitTimeResult.hasWaitTime) {
        return {status: 'wait', waitTime: waitTimeResult.waitTime};
      }

      const usernameError = getBotUsernameError(error);
      if(usernameError) {
        return {status: 'username', error: usernameError};
      }

      return {status: 'error'};
    }
  }

  // a verifier bot's owner marks a user, bot or channel as verified by it; the peer gets the mark once it accepts
  public setCustomVerification(botId: BotId, peerId: PeerId, enabled: boolean, description?: TextWithEntities) {
    return this.apiManager.invokeApi('bots.setCustomVerification', {
      bot: this.appUsersManager.getUserInput(botId),
      peer: this.appPeersManager.getInputPeerById(peerId),
      enabled,
      custom_description: enabled && description?.text ? description : undefined
    });
  }

  // the bot's owner starts a chat between the bot and up to 10 users; true when at least one was invited
  public inviteUsersToBot(botId: BotId, userIds: UserId[]) {
    return this.apiManager.invokeApi('messages.inviteUsersToBot', {
      bot: this.appUsersManager.getUserInput(botId),
      users: userIds.map((userId) => this.appUsersManager.getUserInput(userId))
    });
  }

  // `additional` checks a Premium username to add to an existing bot, not one to create a bot with
  public async checkUsername(username: string, additional?: boolean): Promise<CheckUsernameResult> {
    try {
      const isAvailable = await this.apiManager.invokeApi('bots.checkUsername', {
        username,
        additional
      });
      return isAvailable ? 'available' : 'taken';
    } catch(e) {
      return getBotUsernameError(e as ApiError) || 'error';
    }
  }
}
