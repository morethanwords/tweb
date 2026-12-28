/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import forgetFailedRequest from '@helpers/forgetFailedRequest';
import {getFloodWaitTime} from '@appManagers/utils/getFloodWaitTime';
import tsNow from '@helpers/tsNow';
import {Chat, InputChannel, InputNotifyPeer, InputPeerNotifySettings, NotificationSound, NotifyPeer, Peer, PeerNotifySettings, ReactionNotificationsFrom, ReactionsNotifySettings, Update, Updates} from '@layer';
import {MUTE_UNTIL} from '@appManagers/constants';
import throttle from '@helpers/schedulers/throttle';
import convertInputKeyToKey from '@helpers/string/convertInputKeyToKey';
import noop from '@helpers/noop';
import {AppManager} from '@appManagers/manager';
import ctx from '@environment/ctx';
import assumeType from '@helpers/assumeType';
import appTabsManager from '@appManagers/appTabsManager';
import commonStateStorage from '@lib/commonStateStorage';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import type {
  NotificationBuildMessageTaskPayload,
  NotificationBuildStoryTaskPayload,
  NotificationBuildStoryReactionTaskPayload,
  NotificationBuildTaskPayload
} from '@lib/apiManagerProxy';
import type {MyTopPeer} from '@appManagers/appUsersManager';
import type {BotMessagesNotify, GlobalNotifySettingsKey, State} from '@config/state';

type NotificationBuildPayload =
  Omit<NotificationBuildMessageTaskPayload, 'accountNumber' | 'isOtherTabActive'> |
  Omit<NotificationBuildStoryTaskPayload, 'accountNumber' | 'isOtherTabActive'> |
  Omit<NotificationBuildStoryReactionTaskPayload, 'accountNumber' | 'isOtherTabActive'>;

type ImSadAboutIt = Promise<PeerNotifySettings> | PeerNotifySettings;
type MyNotifyPeer = NotifyPeer.notifyUsers['_'] | NotifyPeer.notifyChats['_'] | NotifyPeer.notifyBroadcasts['_'];
type MyInputNotifyPeer =
  InputNotifyPeer.inputNotifyUsers['_'] |
  InputNotifyPeer.inputNotifyChats['_'] |
  InputNotifyPeer.inputNotifyBroadcasts['_'];
type OwnSettingsKey = 'notifyPeer' | 'notifyForumTopic' | 'notifyCommunity';
type PeerNotifyTarget = {peerId: PeerId, threadId?: number};

const NOTIFY_PEER_TYPES: MyInputNotifyPeer[] = ['inputNotifyBroadcasts', 'inputNotifyUsers', 'inputNotifyChats'];

const getSettingsClockKey = (kind: OwnSettingsKey | 'type' | 'reactions', key: string | number) => kind + ':' + key;
const REACTIONS_CLOCK_KEY = getSettingsClockKey('reactions', '');

export type NotifyException = {peerId: PeerId, muted: boolean};
const floodWaitMs = (error: unknown) => {
  const flood = getFloodWaitTime(error as ApiError);
  return flood.hasWaitTime ? flood.waitTime * 1000 : 0;
};

export class AppNotificationsManager extends AppManager {
  private peerSettings = {
    notifyPeer: {} as {[peerId: string]: ImSadAboutIt},
    notifyCommunity: {} as {[communityId: string]: ImSadAboutIt},
    notifyUsers: null as ImSadAboutIt | null | undefined,
    notifyChats: null as ImSadAboutIt | null | undefined,
    notifyBroadcasts: null as ImSadAboutIt | null | undefined,
    notifyForumTopic: {} as {[peerId_threadId: string]: ImSadAboutIt}
  };
  private exceptions: Partial<Record<GlobalNotifySettingsKey, Map<PeerId, boolean>>> | undefined;
  private resetting: Promise<void> | undefined;
  // The settings clock: ticks with every change here (`settingsChangedAt` per key, `settingsResetAt` per Reset All); an answer asked for at a tick (`askedAt`) is not kept over what changed after it, and is `stale` after a reset
  private settingsClock = 0;
  private settingsResetAt = 0;
  private settingsChangedAt = new Map<string, number>();

  private getNotifyPeerTypePromise: Promise<any> | undefined;

  private checkMuteUntilTimeout: number | undefined;
  private checkMuteUntilThrottled: () => void;

  private notifyContactsSignUp: Promise<boolean> | undefined;

  private reactionsNotifySettings: Promise<ReactionsNotifySettings> | ReactionsNotifySettings | undefined;

  private botMessagesNotify: State['botMessagesNotify'] = {};

  protected after() {
    this.checkMuteUntilThrottled = throttle(this.checkMuteUntil, 1000, false);

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateNotifySettings: this.onUpdateNotifySettings
    });

    return this.appStateManager.getState().then((state) => {
      this.botMessagesNotify = state.botMessagesNotify;
      if(state.notifySettings) {
        for(const key in state.notifySettings) {
          assumeType<MyNotifyPeer>(key);
          const settings = state.notifySettings[key];
          if(!settings) continue;
          this.savePeerSettings({
            key,
            settings
          });
        }
      }
    });
  }

  public getNotifySettings(peer: InputNotifyPeer): ImSadAboutIt {
    let key: any = convertInputKeyToKey(peer._);
    let obj: any = this.peerSettings[key as MyNotifyPeer];

    let peerId: PeerId | undefined;
    let threadId: number | undefined;
    let communityId: ChatId | undefined;
    if(peer._ === 'inputNotifyPeer' || peer._ === 'inputNotifyForumTopic') {
      peerId = this.appPeersManager.getPeerId(peer.peer);
      if(peer._ === 'inputNotifyForumTopic') {
        threadId = this.getTopicThreadId(peer);
      }

      key = this.getPeerKey(peerId, threadId);
      obj = obj[key];
    } else if(peer._ === 'inputNotifyCommunity') {
      communityId = key = (peer.community as InputChannel.inputChannel).channel_id;
      obj = this.peerSettings.notifyCommunity[key];
    }

    if(obj) {
      return obj;
    }

    const container: any = peerId ?
      this.peerSettings[threadId ? 'notifyForumTopic' : 'notifyPeer'] :
      communityId ?
        this.peerSettings.notifyCommunity :
        this.peerSettings;
    const promise: Promise<PeerNotifySettings> = container[key] = this.invokeAfterReset(() => {
      return this.apiManager.invokeApi('account.getNotifySettings', {peer});
    }).then(({result: settings, askedAt, stale}) => {
      if(stale) {
        if(container[key] === promise) delete container[key];
        return this.getNotifySettings(peer);
      }

      return this.savePeerSettings({
        key,
        peerId,
        communityId,
        threadId,
        settings,
        askedAt
      });
    });

    return forgetFailedRequest(promise, () => container[key], () => delete container[key], floodWaitMs);
  }

  public getNotifyPeerTypeSettings() {
    if(this.getNotifyPeerTypePromise) return this.getNotifyPeerTypePromise;

    const promises = NOTIFY_PEER_TYPES.map((inputKey) => {
      return this.getNotifySettings({_: inputKey});
    });

    return this.getNotifyPeerTypePromise = forgetFailedRequest(
      Promise.all(promises),
      () => this.getNotifyPeerTypePromise,
      () => this.getNotifyPeerTypePromise = undefined
    );
  }

  public generateLocalNotifySettingsUpdate(peer: InputNotifyPeer, settings: InputPeerNotifySettings) {
    const notifyPeer: NotifyPeer = peer._ === 'inputNotifyCommunity' ? {
      _: 'notifyCommunity',
      community_id: (peer.community as InputChannel.inputChannel).channel_id
    } : {
      ...peer as any,
      _: convertInputKeyToKey(peer._)
    };

    const {sound, stories_sound, ...rest} = settings;
    const notifySettings: PeerNotifySettings = {...rest, _: 'peerNotifySettings'};
    if('sound' in settings) notifySettings.other_sound = sound;
    if('stories_sound' in settings) notifySettings.stories_other_sound = stories_sound;

    this.apiUpdatesManager.processLocalUpdate({
      _: 'updateNotifySettings',
      peer: notifyPeer,
      notify_settings: notifySettings
    });
  }

  public updateNotifySettings(peer: InputNotifyPeer, settings: InputPeerNotifySettings) {
    return this.invokeAfterReset(() => {
      return this.apiManager.invokeApi('account.updateNotifySettings', {peer, settings});
    }).then(({stale}) => {
      if(!stale) {
        this.generateLocalNotifySettingsUpdate(peer, settings);
      }
    });
  }

  /** `account.updateNotifySettings` replaces every field, so the rest travel along (its own, never inherited ones); `undefined` drops the field. */
  public async editNotifySettings(
    peer: InputNotifyPeer.inputNotifyPeer | InputNotifyPeer.inputNotifyForumTopic | InputNotifyPeer.inputNotifyCommunity,
    edit: Partial<Omit<InputPeerNotifySettings, '_'>>,
    local?: boolean
  ): Promise<void> {
    // no Reset All in between, or the fields it clears would travel along
    const {result: current, stale} = await this.invokeAfterReset(async() => this.getNotifySettings(peer));
    if(stale || this.resetting) {
      return this.editNotifySettings(peer, edit, local);
    }

    const settings: InputPeerNotifySettings = {
      ...current,
      _: 'inputPeerNotifySettings',
      sound: current.other_sound,
      stories_sound: current.stories_other_sound
    };

    for(const key in edit) {
      const value = edit[key as keyof typeof edit];
      if(value === undefined) delete settings[key as keyof typeof edit];
      else (settings as any)[key] = value;
    }

    if(local) this.generateLocalNotifySettingsUpdate(peer, settings);
    else return this.updateNotifySettings(peer, settings);
  }

  public resetNotifySettings() {
    return this.resetting ??= this.performResetNotifySettings().finally(() => {
      this.resetting = undefined;
    });
  }

  /** `stale` when a Reset All went through while the request was out. */
  private async invokeAfterReset<T>(invoke: (askedAt: number) => Promise<T>) {
    while(this.resetting) {
      await this.resetting.catch(noop);
    }

    const askedAt = this.settingsClock;
    const result = await invoke(askedAt);
    return {result, askedAt, stale: this.settingsResetAt > askedAt};
  }

  /** Read before asking for what holds a chat's settings, handed to savePeerSettings so they do not overwrite later local changes. */
  public getSettingsClock() {
    return this.settingsClock;
  }

  private isChangedSince(clockKey: string, askedAt: number) {
    const changedAt = this.settingsChangedAt.get(clockKey);
    return this.settingsResetAt > askedAt || (changedAt !== undefined && changedAt > askedAt);
  }

  private async performResetNotifySettings() {
    await this.apiManager.invokeApi('account.resetNotifySettings');
    this.settingsResetAt = ++this.settingsClock;

    const exceptions = this.exceptions;
    this.exceptions = undefined;

    const ownKeys: OwnSettingsKey[] = ['notifyPeer', 'notifyForumTopic', 'notifyCommunity'];
    for(const ownKey of ownKeys) {
      const container = this.peerSettings[ownKey];
      for(const key in container) {
        const settings = container[key];
        if(settings instanceof Promise) {
          delete container[key];
        } else if(Object.keys(settings).some((field) => field !== '_' && field !== 'flags')) {
          this.saveOwnSettingsUpdate(ownKey, key, {_: 'peerNotifySettings'});
        }
      }
    }

    if(exceptions) {
      this.exceptions = {};
      for(const key in exceptions) {
        this.exceptions[key as GlobalNotifySettingsKey] = new Map();
        this.dispatchExceptions(key as GlobalNotifySettingsKey);
      }
    }

    this.notifyContactsSignUp = undefined;
    this.reactionsNotifySettings = undefined;

    this.getNotifyPeerTypePromise = undefined;
    await Promise.all(NOTIFY_PEER_TYPES.map(async(inputKey) => {
      const key = convertInputKeyToKey<MyNotifyPeer>(inputKey);
      this.forgetTypeSettings(key);
      const askedAt = this.settingsClock;
      const settings = await this.apiManager.invokeApi('account.getNotifySettings', {peer: {_: inputKey}}).catch(noop);
      if(settings && !this.isChangedSince(getSettingsClockKey('type', key), askedAt)) {
        this.apiUpdatesManager.saveUpdate({_: 'updateNotifySettings', peer: {_: key}, notify_settings: settings});
      }
    }));

    this.rootScope.dispatchEvent('notify_settings_reset');
  }

  /** Chats with an own `mute_until` (tdesktop counts them so); the list follows every `notify_exceptions`. */
  public getNotifyExceptions(inputKey: MyInputNotifyPeer): Promise<NotifyException[]> {
    return this.invokeAfterReset((askedAt) => this.apiManager.invokeApiSingleProcess({
      method: 'account.getNotifyExceptions',
      params: {peer: {_: inputKey}},
      // A request after Reset All needs a different key so it cannot join a request made before the reset.
      options: {cacheKey: inputKey + '_' + this.settingsResetAt},
      processResult: (updates) => {
        if(this.settingsResetAt > askedAt) {
          return;
        }

        const key = convertInputKeyToKey<GlobalNotifySettingsKey>(inputKey);
        const exceptionsMap = this.exceptions ??= {};
        // Applying the response updates would otherwise mutate the exception list while it is being replaced.
        delete exceptionsMap[key];

        const exceptions = new Map<PeerId, boolean>();
        const add = (peerId: PeerId, settings: PeerNotifySettings) => {
          // The server can include peers of other types even when the request names one type.
          const {_: peerInputKey} = this.appPeersManager.getInputNotifyPeerById({peerId, ignorePeerId: true});
          if(peerInputKey === inputKey && this.isNotifyException(peerId, settings)) {
            exceptions.set(peerId, this.isMuted(settings));
          }
        };

        const peerClockKey = getSettingsClockKey('notifyPeer', '');
        const changed = [...this.settingsChangedAt]
        .filter(([clockKey, changedAt]) => changedAt > askedAt && clockKey.startsWith(peerClockKey))
        .sort(([, a], [, b]) => b - a);
        for(const [clockKey] of changed) {
          const peerId = clockKey.slice(peerClockKey.length).toPeerId();
          add(peerId, this.getPeerLocalSettings({peerId, respectType: false}));
        }

        if('updates' in updates) {
          this.appPeersManager.saveApiPeers(updates as Updates.updates);
          for(const update of (updates as Updates.updates).updates) {
            if(update._ !== 'updateNotifySettings' || update.peer._ !== 'notifyPeer') {
              continue;
            }

            const peerId = this.appPeersManager.getPeerId(update.peer.peer);
            if(!this.isChangedSince(getSettingsClockKey('notifyPeer', this.getPeerKey(peerId)), askedAt)) {
              this.apiUpdatesManager.saveUpdate(update);
              add(peerId, update.notify_settings);
            }
          }
        }

        exceptionsMap[key] = exceptions;
        return this.getExceptionsList(key);
      }
    })).then(({result, stale}) => {
      return stale || result === undefined ? this.getNotifyExceptions(inputKey) : result;
    });
  }

  public resetPeersNotifySettings(peerIds: PeerId[]) {
    return Promise.all(peerIds.map((peerId) => {
      return this.updateNotifySettings(
        this.appPeersManager.getInputNotifyPeerById({peerId}),
        {_: 'inputPeerNotifySettings'}
      );
    }));
  }

  private getExceptionsList(key: GlobalNotifySettingsKey): NotifyException[] {
    const exceptions = this.exceptions?.[key];
    return exceptions ? [...exceptions].map(([peerId, muted]) => ({peerId, muted})) : [];
  }

  private dispatchExceptions(key: GlobalNotifySettingsKey) {
    this.rootScope.dispatchEvent('notify_exceptions', {key, exceptions: this.getExceptionsList(key)});
  }

  private isNotifyException(peerId: PeerId, settings: PeerNotifySettings) {
    if(settings.mute_until === undefined || peerId === this.appPeersManager.peerId) {
      return false;
    }

    if(peerId.isUser()) {
      const user = this.appUsersManager.getUser(peerId.toUserId());
      return !!user && !user.pFlags.deleted;
    }

    const chat = this.appChatsManager.getChat(peerId.toChatId());
    return !!chat &&
      chat._ !== 'chatForbidden' &&
      chat._ !== 'channelForbidden' &&
      !(chat as Chat.chat).pFlags.deactivated &&
      !this.appPeersManager.isCommunity(peerId);
  }

  private updateException(peerId: PeerId, settings: PeerNotifySettings) {
    if(!this.exceptions) {
      return;
    }

    const {_: inputKey} = this.appPeersManager.getInputNotifyPeerById({peerId, ignorePeerId: true});
    const key = convertInputKeyToKey<GlobalNotifySettingsKey>(inputKey);
    const exceptions = this.exceptions[key];
    if(!exceptions) {
      return;
    }

    const isException = this.isNotifyException(peerId, settings);
    const muted = isException && this.isMuted(settings);
    if(isException ? exceptions.get(peerId) === muted : !exceptions.has(peerId)) {
      return;
    }

    if(!isException) exceptions.delete(peerId);
    else if(exceptions.has(peerId)) exceptions.set(peerId, muted);
    else this.exceptions[key] = new Map([[peerId, muted], ...exceptions]);

    this.dispatchExceptions(key);
  }

  /** This client's sound is the `other` one, as in tdesktop. */
  public isPeerLocalSoundOff(options: PeerNotifyTarget) {
    const validated = this.validatePeerSettings(options);
    if(!validated) return false;

    let sound: NotificationSound | undefined;
    if(validated.threadId) {
      sound = this.getPeerLocalSettings({...validated, respectType: false}).other_sound;
    }

    sound ??= this.getPeerLocalSettings({peerId: validated.peerId}).other_sound;
    return sound?._ === 'notificationSoundNone';
  }

  /**
   * A chat or topic whose settings fail to load counts as one with none of its own, as in tdesktop. Not while the server
   * asks to wait: that refusal is kept for the whole wait, and a muted chat would notify about everything in it.
   */
  public async ensurePeerNotifySettings(options: PeerNotifyTarget) {
    const validated = this.validatePeerSettings({...options});
    if(!validated) {
      await this.getNotifyPeerTypeSettings();
      return;
    }

    const {peerId, threadId} = validated;
    const orNone = (settings: ReturnType<AppNotificationsManager['getNotifySettings']>) => Promise.resolve(settings).catch((error) => {
      if(floodWaitMs(error)) throw error;
    });
    const communityId = this.getLinkedCommunityId(peerId);
    let communityPromise = communityId ? this.peerSettings.notifyCommunity[communityId] : undefined;
    if(communityId && !communityPromise) {
      const community = this.appChatsManager.getChannelInput(communityId);
      if(community && community._ !== 'inputChannelEmpty') {
        communityPromise = this.getNotifySettings({_: 'inputNotifyCommunity', community});
      }
    }

    await Promise.all([
      this.getNotifyPeerTypeSettings(),
      orNone(this.getNotifySettings(this.appPeersManager.getInputNotifyPeerById({peerId}))),
      threadId && orNone(this.getNotifySettings(this.appPeersManager.getInputNotifyPeerById({peerId, threadId}))),
      communityPromise && Promise.resolve(communityPromise).catch(noop)
    ]);
  }

  public async isPeerSoundOff(options: PeerNotifyTarget) {
    const validated = this.validatePeerSettings({...options});
    if(!validated) return false;

    await this.ensurePeerNotifySettings(validated);
    return this.isPeerLocalSoundOff(validated);
  }

  public setPeerSoundOff(options: PeerNotifyTarget, off: boolean) {
    const validated = this.validatePeerSettings({...options});
    if(!validated) return;

    return this.editNotifySettings(this.appPeersManager.getInputNotifyPeerById(validated), {
      sound: {_: off ? 'notificationSoundNone' : 'notificationSoundDefault'}
    });
  }

  /** Whether bots' messages notify whatever the chat does; a topic without its own setting takes the chat's. `undefined`: as anyone's */
  public getBotMessagesNotify({peerId, threadId}: PeerNotifyTarget) {
    return this.botMessagesNotify[this.getPeerKey(peerId, threadId)] ?? this.botMessagesNotify[peerId];
  }

  public setBotMessagesNotify({peerId, threadId}: PeerNotifyTarget, value: BotMessagesNotify | undefined) {
    const {[this.getPeerKey(peerId, threadId)]: _, ...rest} = this.botMessagesNotify;
    this.botMessagesNotify = value ? {...rest, [this.getPeerKey(peerId, threadId)]: value} : rest;
    return this.appStateManager.pushToState('botMessagesNotify', this.botMessagesNotify);
  }

  public getContactSignUpNotification(): Promise<boolean> {
    if(this.notifyContactsSignUp) return this.notifyContactsSignUp;
    const promise: Promise<boolean> = this.notifyContactsSignUp = this.invokeAfterReset(() => {
      return this.apiManager.invokeApi('account.getContactSignUpNotification');
    }).then(({result: silent, stale}) => {
      if(!stale) {
        return !silent;
      }

      if(this.notifyContactsSignUp === promise) this.notifyContactsSignUp = undefined;
      return this.getContactSignUpNotification();
    });

    return forgetFailedRequest(promise, () => this.notifyContactsSignUp, () => this.notifyContactsSignUp = undefined, floodWaitMs);
  }

  public setContactSignUpNotification(silent: boolean) {
    this.invokeAfterReset(() => {
      return this.apiManager.invokeApi('account.setContactSignUpNotification', {silent});
    }).then(({stale}) => {
      if(!stale) {
        this.notifyContactsSignUp = Promise.resolve(!silent);
      }
    });
  }

  public getReactionsNotifySettings(): Promise<ReactionsNotifySettings> | ReactionsNotifySettings {
    if(this.reactionsNotifySettings) return this.reactionsNotifySettings;
    const promise: Promise<ReactionsNotifySettings> = this.reactionsNotifySettings = this.invokeAfterReset(() => {
      return this.apiManager.invokeApi('account.getReactionsNotifySettings');
    }).then(({result: settings, askedAt}) => {
      if(!this.isChangedSince(REACTIONS_CLOCK_KEY, askedAt)) {
        return this.reactionsNotifySettings = settings;
      }

      if(this.reactionsNotifySettings === promise) this.reactionsNotifySettings = undefined;
      return this.getReactionsNotifySettings();
    });

    return forgetFailedRequest(promise, () => this.reactionsNotifySettings, () => this.reactionsNotifySettings = undefined, floodWaitMs);
  }

  private isReactionFromAllowed(from: ReactionNotificationsFrom | undefined, fromPeerId: PeerId) {
    if(!from) {
      return false;
    }

    return from._ !== 'reactionNotificationsFromContacts' || this.appPeersManager.isContact(fromPeerId);
  }

  public async getStoryReactionNotifySettings(fromPeerId: PeerId) {
    const settings = await this.getReactionsNotifySettings();
    if(!this.isReactionFromAllowed(settings?.stories_notify_from, fromPeerId)) {
      return;
    }

    return {showPreview: settings.show_previews};
  }

  public async getMessageReactionNotifySettings(fromPeerIds: PeerId[]) {
    const settings = await this.getReactionsNotifySettings();
    const from = settings?.messages_notify_from;
    const fromPeerId = fromPeerIds.find((peerId) => this.isReactionFromAllowed(from, peerId));
    if(!fromPeerId) {
      return;
    }

    return {
      fromPeerId,
      soundOff: settings.sound?._ === 'notificationSoundNone'
    };
  }

  public setReactionsNotifySettings(settings: ReactionsNotifySettings) {
    this.reactionsNotifySettings = settings;
    this.settingsChangedAt.set(REACTIONS_CLOCK_KEY, ++this.settingsClock);
    return this.invokeAfterReset(() => {
      return this.apiManager.invokeApi('account.setReactionsNotifySettings', {settings});
    }).then(({result, askedAt}) => {
      if(!this.isChangedSince(REACTIONS_CLOCK_KEY, askedAt)) {
        return this.reactionsNotifySettings = result;
      }

      if(this.reactionsNotifySettings === settings) this.reactionsNotifySettings = undefined;
      return this.getReactionsNotifySettings();
    });
  }

  private checkMuteUntil = () => {
    if(this.checkMuteUntilTimeout !== undefined) {
      clearTimeout(this.checkMuteUntilTimeout);
      this.checkMuteUntilTimeout = undefined;
    }

    const timestamp = tsNow(true);
    let closestMuteUntil = MUTE_UNTIL;

    const p = (peerNotifySettings: ImSadAboutIt): peerNotifySettings is PeerNotifySettings => {
      if(peerNotifySettings instanceof Promise) {
        return false;
      }

      const muteUntil = peerNotifySettings.mute_until;
      if(!muteUntil) {
        return false;
      }

      if(muteUntil <= timestamp) {
        // ! do not delete it because peer's unique settings will be overwritten in getPeerLocalSettings with type's settings
        peerNotifySettings.mute_until = 0;
        return true;
      } else if(muteUntil < closestMuteUntil) {
        closestMuteUntil = muteUntil;
      }

      return false;
    };

    const ownKeys: OwnSettingsKey[] = ['notifyPeer', 'notifyForumTopic', 'notifyCommunity'];
    for(const ownKey of ownKeys) {
      for(const key in this.peerSettings[ownKey]) {
        const peerNotifySettings = this.peerSettings[ownKey][key];
        if(p(peerNotifySettings)) {
          this.saveOwnSettingsUpdate(ownKey, key, peerNotifySettings);
        }
      }
    }

    const timeout = Math.min(1800e3, (closestMuteUntil - timestamp) * 1000);
    this.checkMuteUntilTimeout = ctx.setTimeout(this.checkMuteUntil, timeout);
  };

  private saveOwnSettingsUpdate(ownKey: OwnSettingsKey, key: string, settings: PeerNotifySettings) {
    let peer: NotifyPeer;
    if(ownKey === 'notifyCommunity') {
      peer = {_: 'notifyCommunity', community_id: key};
    } else {
      const [peerId, threadId] = key.split('_');
      const outputPeer = this.appPeersManager.getOutputPeer(peerId.toPeerId());
      peer = threadId ?
        {_: 'notifyForumTopic', peer: outputPeer, top_msg_id: +threadId} :
        {_: 'notifyPeer', peer: outputPeer};
    }

    this.apiUpdatesManager.saveUpdate({_: 'updateNotifySettings', peer, notify_settings: settings});
  }

  public getTopicThreadId(peer: InputNotifyPeer.inputNotifyForumTopic | NotifyPeer.notifyForumTopic) {
    return this.appMessagesIdsManager.generateMessageId(peer.top_msg_id, (peer.peer as Peer.peerChannel).channel_id);
  }

  public getPeerKey(peerId: PeerId, threadId?: number) {
    return peerId + (threadId ? '_' + threadId : '');
  }

  private forgetTypeSettings(key: MyNotifyPeer) {
    this.peerSettings[key] = undefined;
    this.appStateManager.getState().then((state) => {
      delete state.notifySettings[key];
      this.appStateManager.pushToState('notifySettings', state.notifySettings);
    });
  }

  /** Settings from an answer asked at `askedAt` older than a local change or a Reset All are not kept (the current ones are given); with `changed` they are such a change. */
  public savePeerSettings({key, peerId, communityId, threadId, settings, askedAt, changed}: {
    key?: MyNotifyPeer,
    peerId?: PeerId,
    communityId?: ChatId,
    threadId?: number,
    settings: PeerNotifySettings,
    askedAt?: number,
    changed?: boolean
  }): PeerNotifySettings {
    let obj: any;
    let storageKey: string | number;
    let kind: Parameters<typeof getSettingsClockKey>[0] = 'type';
    let typeKey: MyNotifyPeer | undefined;
    if(peerId) {
      storageKey = this.getPeerKey(peerId, threadId);
      kind = threadId ? 'notifyForumTopic' : 'notifyPeer';
      obj = this.peerSettings[kind];
    } else if(communityId) {
      storageKey = communityId;
      kind = 'notifyCommunity';
      obj = this.peerSettings.notifyCommunity;
    } else if(key) {
      storageKey = key;
      typeKey = key;
      obj = this.peerSettings;
    } else {
      return settings;
    }

    const clockKey = getSettingsClockKey(kind, storageKey);
    if(askedAt !== undefined && this.isChangedSince(clockKey, askedAt)) {
      const kept = obj[storageKey];
      return kept && !(kept instanceof Promise) ? kept : {_: 'peerNotifySettings'};
    }

    if(changed) {
      this.settingsChangedAt.set(clockKey, ++this.settingsClock);
    }

    obj[storageKey] = settings;

    if(typeKey) {
      const globalKey = typeKey;
      this.rootScope.dispatchEvent('notify_peer_type_settings', {key: globalKey, settings});
      this.appStateManager.getState().then((state) => {
        const notifySettings = state.notifySettings;
        notifySettings[globalKey] = settings;
        this.appStateManager.pushToState('notifySettings', notifySettings);
      });
    } else {
      this.checkMuteUntilThrottled();
      if(peerId && !threadId) {
        this.updateException(peerId, settings);
      }
    }

    return settings;
  }

  public isMuted(peerNotifySettings: PeerNotifySettings) {
    return peerNotifySettings._ === 'peerNotifySettings' &&
      (peerNotifySettings.silent || (peerNotifySettings.mute_until !== undefined && (peerNotifySettings.mute_until * 1000) > tsNow()));
  }

  private getPeerMuted(peerId: PeerId) {
    const ret = this.getNotifySettings({_: 'inputNotifyPeer', peer: this.appPeersManager.getInputPeerById(peerId)});
    return (ret instanceof Promise ? ret : Promise.resolve(ret))
    .then((peerNotifySettings) => this.isMuted(peerNotifySettings));
  }

  private getLinkedCommunityId(peerId: PeerId): ChatId | undefined {
    if(peerId.isUser()) {
      return;
    }

    const chat = this.appChatsManager.getChat(peerId.toChatId());
    return chat?._ === 'channel' ? chat.linked_community_id : undefined;
  }

  private getPeerLocalSettings({
    peerId,
    respectType = true,
    threadId
  }: {
    peerId: PeerId,
    respectType?: boolean,
    threadId?: number
  }): PeerNotifySettings {
    const n: PeerNotifySettings = {
      _: 'peerNotifySettings'
    };

    const peerKey = this.getPeerKey(peerId, threadId);
    const notifySettings = this.peerSettings[threadId ? 'notifyForumTopic' : 'notifyPeer'][peerKey];
    if(notifySettings && !(notifySettings instanceof Promise)) {
      Object.assign(n, notifySettings);
    }

    if(respectType) {
      const applyFallback = (settings: ImSadAboutIt | null | undefined) => {
        if(!settings || settings instanceof Promise) {
          return;
        }

        for(const i in settings) {
          // @ts-ignore
          if(n[i] === undefined) {
            // @ts-ignore
            n[i] = settings[i];
          }
        }
      };

      const communityId = this.getLinkedCommunityId(peerId);
      if(communityId) {
        applyFallback(this.peerSettings.notifyCommunity[communityId]);
      }

      const inputNotify = this.appPeersManager.getInputNotifyPeerById({peerId, ignorePeerId: true, threadId});
      const key = convertInputKeyToKey(inputNotify._);
      applyFallback(this.peerSettings[key as MyNotifyPeer]);
    }

    return n;
  }

  public validatePeerSettings<T extends Parameters<AppNotificationsManager['getPeerLocalSettings']>[0]>(options: T): T | undefined {
    if(options.peerId === this.appPeersManager.peerId) return;
    if(options.threadId && !this.appPeersManager.isForum(options.peerId) && !this.appPeersManager.isBotforum(options.peerId)) options.threadId = undefined;
    return options;
  }

  public isPeerLocalMuted(options: Parameters<AppNotificationsManager['getPeerLocalSettings']>[0]): boolean {
    const validated = this.validatePeerSettings(options);
    if(!validated) return false;

    if(validated.threadId) {
      const notifySettings = this.getPeerLocalSettings({...validated, respectType: false});
      if(notifySettings.silent !== undefined || notifySettings.mute_until !== undefined) {
        return this.isMuted(notifySettings);
      } else {
        return this.isPeerLocalMuted({...validated, threadId: undefined});
      }
    }

    const notifySettings = this.getPeerLocalSettings(validated);
    const isMuted = this.isMuted(notifySettings);
    return isMuted;
  }

  /** The peer's own choice, then its Community's, then the private chats one */
  private async getPeerStoriesSetting(peerId: PeerId, key: 'stories_muted' | 'stories_hide_sender') {
    const users: InputNotifyPeer = {_: 'inputNotifyUsers'};
    const peer: InputNotifyPeer = {_: 'inputNotifyPeer', peer: this.appPeersManager.getInputPeerById(peerId)};
    await Promise.all([this.getNotifySettings(users), this.getNotifySettings(peer)]);

    // * the Community's are waited for whatever the chat's own say now, as those can be cleared meanwhile. An unset
    // * entry is asked for: taken as no choice, it would show an author the Community hides
    const communityId = this.getLinkedCommunityId(peerId);
    let asked = communityId ? this.peerSettings.notifyCommunity[communityId] : undefined;
    const community = communityId && !asked && this.appChatsManager.getChannelInput(communityId);
    if(community && community._ !== 'inputChannelEmpty') {
      asked = this.getNotifySettings({_: 'inputNotifyCommunity', community});
    }

    await Promise.resolve(asked).catch(noop);

    // * all three are taken anew in one step after the last wait: a choice saved during any of them counts. The
    // * Community's failure is thrown only where its answer is needed, as the chat's own choice stands without it
    const kept = (communityId ? this.peerSettings.notifyCommunity[communityId] : undefined) ?? asked;
    const [own, getCommunitySettings, global] = await Promise.all([
      this.getNotifySettings(peer),
      Promise.resolve(kept).then(
        (settings) => () => settings,
        (err) => (): PeerNotifySettings => {
          throw err;
        }
      ),
      this.getNotifySettings(users)
    ]);
    const value = own?.[key] ?? getCommunitySettings()?.[key];
    // * a Community that cannot be asked may hide its authors: without its answer the author is not shown
    if(value === undefined && key === 'stories_hide_sender' && communityId && !kept) {
      return true;
    }

    return value ?? global?.[key];
  }

  /** None set means the server default ("Important Stories"). */
  public async isPeerStoriesMuted(peerId: PeerId) {
    const muted = await this.getPeerStoriesSetting(peerId, 'stories_muted');
    if(muted !== undefined) {
      return muted;
    }

    const topPeers = await this.appUsersManager.getTopPeers('correspondents').catch((): MyTopPeer[] => []);
    return !topPeers.slice(0, 5).some((topPeer) => topPeer.id === peerId);
  }

  public async isPeerStoriesSenderHidden(peerId: PeerId) {
    return !!(await this.getPeerStoriesSetting(peerId, 'stories_hide_sender'));
  }

  public toggleStoriesMute(peerId: PeerId, muted: boolean | undefined, local?: boolean) {
    return this.editNotifySettings({
      _: 'inputNotifyPeer',
      peer: this.appPeersManager.getInputPeerById(peerId)
    }, {stories_muted: muted}, local);
  }

  public async getNotificationTab(peerId: PeerId) {
    const settings = await commonStateStorage.get('settings', false);

    let tabs = appTabsManager.getTabs();
    if(!settings?.notifyAllAccounts)
      tabs = tabs.filter((tab) => tab.state.accountNumber === this.getAccountNumber());

    tabs.sort((a, b) => a.state.idleStartTime - b.state.idleStartTime);

    let tab = tabs.find((tab) => {
      const {chatPeerIds, accountNumber} = tab.state;
      return accountNumber === this.getAccountNumber() && chatPeerIds[chatPeerIds.length - 1] === peerId;
    });

    if(!tab) {
      tab = tabs.find((tab) => tab.state.accountNumber === this.getAccountNumber());
    }

    if(!tab && tabs.length) {
      tab = !tabs[0].state.idleStartTime ? tabs[0] : tabs[tabs.length - 1];
    }

    return tab;
  }

  /** Drops it when it belongs to the first difference after app start and the user sits in that tab: it replays the whole backlog, the badges tell the same. */
  public async routeNotification(
    peerId: PeerId,
    payload: NotificationBuildPayload,
    isInitialSync = this.apiUpdatesManager.isInitialSync()
  ) {
    if(await this.appPeersManager.isPeerRestricted(peerId)) {
      return;
    }

    const tab = await this.getNotificationTab(peerId);
    // not posted to no tab in particular: it would go to every tab, each playing the sound
    if(!tab) {
      return;
    }

    const isOtherTabActive = !!tab.state.idleStartTime;
    if(!isOtherTabActive && isInitialSync) {
      return;
    }

    const port = MTProtoMessagePort.getInstance<false>();
    port.invokeVoid('notificationBuild', {
      ...payload,
      accountNumber: this.getAccountNumber(),
      isOtherTabActive
    } as NotificationBuildTaskPayload, tab.source);
  }

  private onUpdateNotifySettings = (update: Update.updateNotifySettings) => {
    const {peer} = update;
    const isTopic = peer._ === 'notifyForumTopic';
    const isPeerType = peer._ === 'notifyPeer' || isTopic;
    const isCommunity = peer._ === 'notifyCommunity';
    const peerId = isPeerType ? this.appPeersManager.getPeerId(peer.peer) : undefined;
    const communityId = isCommunity ? peer.community_id : undefined;
    const key = !isPeerType && !isCommunity ? peer._ : undefined;
    const threadId = isTopic ? this.getTopicThreadId(peer) : undefined;
    this.savePeerSettings({
      key,
      peerId,
      communityId,
      threadId,
      settings: update.notify_settings,
      changed: true
    });
    if(communityId) {
      this.appCommunitiesManager.saveCommunityNotifySettings(
        communityId.toChatId(),
        update.notify_settings
      );
      const dialogs = this.dialogsStorage.getFolderDialogs(0)
      .concat(this.dialogsStorage.getFolderDialogs(1));
      dialogs.forEach((dialog) => {
        if(
          dialog._ === 'dialog' &&
          dialog.peerId &&
          String(this.getLinkedCommunityId(dialog.peerId)) === String(communityId)
        ) {
          this.rootScope.dispatchEvent('dialog_notify_settings', dialog);
        }
      });
    }

    this.rootScope.dispatchEvent('notify_settings', update);
  };
}
