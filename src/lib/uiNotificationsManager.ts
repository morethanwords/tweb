import type {PushNotificationObject} from '@lib/serviceWorker/push';
import type {ChatTarget} from '@components/chat/chatTarget';
import {ChatType} from '@components/chat/chatType';
import {MOUNT_CLASS_TO} from '@config/debug';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import wrapMessageForReply from '@components/wrappers/messageForReply';
import {wrapGramTransferReactionText} from '@components/wallet/transferText';
import {FontFamily} from '@config/font';
import {getNotificationTag, getNotificationTagAccount, NOTIFICATION_BADGE_PATH, NOTIFICATION_ICON_PATH} from '@config/notifications';
import {IS_APPLE_MOBILE, IS_MOBILE} from '@environment/userAgent';
import IS_VIBRATE_SUPPORTED from '@environment/vibrateSupport';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import idleController from '@helpers/idleController';
import noop from '@helpers/noop';
import withTimeout from '@helpers/schedulers/withTimeout';
import tsNow from '@helpers/tsNow';
import {User} from '@layer';
import I18n, {FormatterArguments, LangPackKey} from '@lib/langPack';
import singleInstance from '@lib/singleInstance';
import fixEmoji from '@lib/richTextProcessor/fixEmoji';
import wrapPlainText from '@lib/richTextProcessor/wrapPlainText';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import getReactionEmoticon from '@appManagers/utils/reactions/getReactionEmoticon';
import type {MyMessage} from '@appManagers/appMessagesManager';
import isOwnScheduledMessage from '@appManagers/utils/messages/isOwnScheduledMessage';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {logger} from '@lib/logger';
import createSerializedQueue from '@helpers/createSerializedQueue';
import webPushApiManager from '@lib/webPushApiManager';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import {getAccountSwitchingTo, getCurrentAccount, getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import limitSymbols from '@helpers/string/limitSymbols';
import apiManagerProxy, {NotificationBuildTaskPayload, NotificationBuildStoryTaskPayload, NotificationBuildStoryReactionTaskPayload} from '@lib/apiManagerProxy';
import {getPendingNotificationsCount, modifyPendingNotifications, NotificationKey} from '@lib/commonStateStorage';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {createProxiedManagersForAccount} from '@lib/getProxiedManagers';
import type {AppManagers} from '@lib/managers';
import AccountController from '@lib/accounts/accountController';
import createNotificationImage from '@helpers/createNotificationImage';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import {FOLDER_ID_ALL} from '@appManagers/constants';
import PasscodeLockScreenController from '@components/passcodeLock/passcodeLockScreenController';
import {StateSettings} from '@config/state';
import {useAppSettings} from '@stores/appSettings';
import {unwrap} from 'solid-js/store';
import AudioAssetPlayer from '@helpers/audioAssetPlayer';
import {ObjectURLScope} from '@helpers/objectUrl';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import {createEffect, createRoot, createSignal, on} from 'solid-js';
import appNavigationController from '@components/appNavigationController';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

type MyNotification = Notification & {
  hidden?: boolean,
  show?: () => void,
};

export type NotifyOptions = Partial<{
  tag: string;
  image: string;
  key: NotificationKey;
  title: string;
  message: string;
  silent: boolean;
  onclick: () => unknown;
  noIncrement: boolean;
  noSound: boolean;
  /** the message was read while the notification was built: nothing is shown, or what is shown is closed */
  isCancelled: () => boolean;
  ringtoneId: DocId;
}>;

export type NotificationSettings = StateSettings['notifications'];

const SHOW_NOTIFICATIONS_FOR_OTHER_ACCOUNT = false;

// * push loc_key prefix of a reaction to our own story ('REACT_STORY', 'REACT_STORY_HIDDEN')
const STORY_REACTION_LOC_KEY = 'REACT_STORY';

// Cancellation arrives per message. Batch it to avoid a storage write for each message.
const CANCEL_FLUSH_TIMEOUT = 100;

type Account = {managers: AppManagers};
type CancelledRanges = Map<PeerId, number>;

function matchesCancelledRange(key: NotificationKey, accountNumber: ActiveAccountNumber, ranges?: CancelledRanges) {
  if(!ranges) {
    return false;
  }

  const [type, keyAccountNumber, peerId, mid] = key.split('_');
  if(type !== 'msg' || +keyAccountNumber !== accountNumber) {
    return false;
  }

  const maxId = ranges.get(+peerId as PeerId);
  return maxId !== undefined && +mid <= maxId;
}

/** The rest open the chat at its first unread message, as in tdesktop: at the newest one those above it would be read unseen */
function opensAtMessage(message: MyMessage, isBroadcast: boolean, isOwnScheduled: boolean) {
  return !isBroadcast && !!(isOwnScheduled || message.pFlags.out || (message.pFlags.mentioned && message.peerId!.isAnyChat()));
}

/** Who answers for a channel is written to by many: the click opens the one who wrote */
async function getDirectMessagesThreadId(managers: AppManagers, peerId: PeerId, {saved_peer_id: savedPeerId}: MyMessage) {
  return peerId.isAnyChat() && savedPeerId && await managers.appPeersManager.canManageDirectMessages(peerId) ?
    getPeerId(savedPeerId) :
    undefined;
}

function wrapUserName(user: User.user) {
  let name = user.first_name || '';
  if(user.last_name) name += ' ' + user.last_name;

  name = limitSymbols(name, 12, 15);
  return wrapPlainText(name);
}

function getKeyAccountNumber(key: string) {
  return +key.split('_')[1] as ActiveAccountNumber;
}

const NOTIFICATION_HIDE_DELAY = 8000;
// As on iOS, a notification that never opens (e.g. waiting for dialogs) must not hold reads indefinitely.
const NOTIFICATION_OPEN_TIMEOUT = 15_000;
// * not 0: Firefox lets a sound of no volume play where it refuses one that can be heard
const PROBE_VOLUME = 0.001;

export class UiNotificationsManager {
  private notificationsUiSupport: boolean;
  private notificationsShown: {[key: NotificationKey]: MyNotification | true};
  private notificationsQueue = createSerializedQueue();
  private notificationIndex: number;
  private soundsPlayed: {[tag: string]: number};
  // * the files of the ringtones played, kept until the lock: they are small (ringtone_size_max) and few
  private ringtoneURLs = new Map<DocId, Promise<string>>();
  private ringtoneURLsScope = new ObjectURLScope();
  private soundId = 0;
  private soundAskedAt = 0;
  private vibrateSupport: boolean;

  private faviconElements: HTMLLinkElement[];

  private titleBackup: string;
  private titleChanged: boolean;
  private titleMiddlewareHelper: MiddlewareHelper;
  private prevFavicon: string | undefined;

  private stopped: boolean;

  private cancelledKeys: Set<NotificationKey>;
  // * the messages whose notification is being built, unread: a message read meanwhile is dropped from here by `cancel`
  private buildingKeys = new Set<NotificationKey>();
  private cancelledRanges: Map<ActiveAccountNumber, CancelledRanges>;
  private cancelTimeout: number | undefined;

  private topMessagesDeferred: CancellablePromise<void>;

  private setAppBadge: (contents?: any) => Promise<void>;

  private log: ReturnType<typeof logger>;

  public accounts: Map<ActiveAccountNumber, Account>;
  private multipleAccounts = createSignal(false);
  public hasMultipleAccounts = this.multipleAccounts[0];

  private audioAssetPlayer: AudioAssetPlayer<Record<'notification', string>>;
  // * of its own, for the default sound to stay loaded
  private ringtonePlayer: AudioAssetPlayer<Record<'ringtone', string>> | undefined;

  private appSettings: StateSettings;

  private get settings() {
    return this.appSettings.notifications;
  }

  public getNotificationsCountForAllAccounts() {
    return getPendingNotificationsCount();
  }

  private async getNotificationsCountForAllAccountsForTitle() {
    const notificationsCount = await this.getNotificationsCountForAllAccounts();
    const shouldCount = (accountNumber: ActiveAccountNumber) =>
      accountNumber === getCurrentAccount() ||
      (SHOW_NOTIFICATIONS_FOR_OTHER_ACCOUNT && !apiManagerProxy.hasTabOpenFor(accountNumber));

    const count = Object.entries(notificationsCount).reduce(
      (prev, [accountNumber, count]) => prev + (shouldCount(+accountNumber as ActiveAccountNumber) ? count : 0) || 0,
      0
    );

    return count;
  }

  private async modifyPendingNotifications(
    accountNumber: ActiveAccountNumber,
    modify: (keys: NotificationKey[]) => NotificationKey[]
  ) {
    if(await modifyPendingNotifications(accountNumber, modify)) {
      rootScope.dispatchEvent('notification_count_update');
    }
  }

  private addPendingNotification(key: NotificationKey, accountNumber: ActiveAccountNumber) {
    return this.modifyPendingNotifications(accountNumber, (keys) => {
      return keys.includes(key) ? keys : keys.concat(key);
    });
  }

  private clearPendingNotifications(accountNumber: ActiveAccountNumber) {
    return this.modifyPendingNotifications(accountNumber, () => []);
  }

  /** The count lives in a storage shared by every tab, so cancelling must go through it too, or the badge sticks when messages are read elsewhere (another tab, client, or this tab before a reload). */
  private queueNotificationCancel(key: NotificationKey) {
    this.cancelledKeys.add(key);
    this.scheduleNotificationCancelFlush();
  }

  private queueNotificationCancelUpTo({accountNumber, peerId, maxId}: BroadcastEvents['notification_cancel_up_to']) {
    let ranges = this.cancelledRanges.get(accountNumber);
    if(!ranges) {
      this.cancelledRanges.set(accountNumber, ranges = new Map());
    }

    ranges.set(peerId, Math.max(ranges.get(peerId) || 0, maxId));
    this.scheduleNotificationCancelFlush();
  }

  private scheduleNotificationCancelFlush() {
    if(this.cancelTimeout !== undefined) {
      return;
    }

    this.cancelTimeout = window.setTimeout(this.flushNotificationCancels, CANCEL_FLUSH_TIMEOUT);
  }

  private flushNotificationCancels = () => {
    this.cancelTimeout = undefined;

    const keys = this.cancelledKeys;
    const ranges = this.cancelledRanges;
    this.cancelledKeys = new Set();
    this.cancelledRanges = new Map();

    // Pushes delivered while the tab was closed are absent from notificationsShown.
    if(ranges.size && webPushApiManager.isAvailable && Notification.permission === 'granted') {
      navigator.serviceWorker.ready.then((registration) => registration.getNotifications()).then((notifications) => {
        for(const notification of notifications) {
          const data: PushNotificationObject = notification.data;
          if(!data?.custom?.peerId || !/^(?:CHAT_|CHANNEL_)?MESSAGE/.test(data.loc_key)) continue;
          const accountNumber = getNotificationTagAccount(notification.tag) as ActiveAccountNumber;
          const maxId = ranges.get(accountNumber)?.get(+data.custom.peerId);
          const messageId = +data.custom.msg_id;
          if(maxId !== undefined && messageId > 0 && messageId <= getServerMessageId(maxId)) {
            this.closeNotification(notification);
          }
        }
      }).catch(noop);
    }

    const accountNumbers = new Set<ActiveAccountNumber>(ranges.keys());
    for(const key of keys) {
      const accountNumber = getKeyAccountNumber(key);
      if(accountNumber) {
        accountNumbers.add(accountNumber);
      }
    }

    for(const accountNumber of accountNumbers) {
      const peerRanges = ranges.get(accountNumber);
      this.modifyPendingNotifications(accountNumber, (pendingKeys) => pendingKeys.filter((key) => {
        return !keys.has(key) && !matchesCancelledRange(key, accountNumber, peerRanges);
      }));
    }
  };

  construct() {
    this.notificationsUiSupport = ('Notification' in window) || ('mozNotification' in navigator);
    this.notificationsShown = {};
    this.notificationIndex = 0;
    this.soundsPlayed = {};
    this.vibrateSupport = IS_VIBRATE_SUPPORTED;

    if(!IS_MOBILE) {
      this.faviconElements = Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="alternate icon"]'));
      this.titleBackup = document.title;
      this.titleChanged = false;
      this.titleMiddlewareHelper = getMiddleware();
    }

    this.stopped = true;

    this.cancelledKeys = new Set();
    this.cancelledRanges = new Map();

    this.topMessagesDeferred = deferredPromise<void>();

    this.setAppBadge = (navigator as any).setAppBadge?.bind(navigator);
    this.setAppBadge?.(0);

    this.log = logger('NOTIFICATIONS');

    this.accounts = new Map();

    this.audioAssetPlayer = new AudioAssetPlayer({
      notification: 'notification.mp3'
    });
    this.audioAssetPlayer.load('notification');

    this.appSettings = useAppSettings()[0];

    rootScope.addEventListener('settings_updated', this.updateLocalSettings);

    rootScope.addEventListener('notification_reset', (peerString) => {
      this.soundReset(peerString);
    });

    rootScope.addEventListener('notification_cancel', (str) => {
      this.cancel(str);
    });

    rootScope.addEventListener('notification_cancel_up_to', (payload) => {
      const {accountNumber, peerId, maxId} = payload;
      const ranges: CancelledRanges = new Map([[peerId, maxId]]);
      for(const key of [...Object.keys(this.notificationsShown), ...this.buildingKeys] as NotificationKey[]) {
        if(matchesCancelledRange(key, accountNumber, ranges)) {
          this.cancel(key);
        }
      }

      this.queueNotificationCancelUpTo(payload);
    });

    if(this.setAppBadge) {
      rootScope.addEventListener('folder_unread', (folder) => {
        if(folder.id === FOLDER_ID_ALL) {
          this.setAppBadge(folder.unreadUnmutedPeerIds.size);
        }
      });
    }

    createRoot((dispose) => {
      createEffect(on(() => this.settings.push, this.onPushConditionsChange));
    });

    rootScope.addEventListener('dialogs_multiupdate', () => {
      this.topMessagesDeferred.resolve();
    });

    webPushApiManager.addEventListener('push_notification_click', (data) => this.openNotification(() => this.onPushClick(data)));
  }

  private async openNotification(open: () => unknown) {
    const release = idleController.holdFocus();
    try {
      await withTimeout(Promise.resolve(open()), NOTIFICATION_OPEN_TIMEOUT);
    } catch(err) {
      this.log.error('Could not open notification', err);
    } finally {
      release();
    }
  }

  private async onPushClick(data: PushNotificationObject) {
    if(data.action === 'push_settings') return;
    if(data.p) {
      if(data.keyIdBase64 === undefined) return;
      data = await apiManagerProxy.pushSingleManager.decryptPush(data.p, data.keyIdBase64);
      data = await apiManagerProxy.serviceMessagePort.invoke('fillPushObject', data);
    }

    // The worker may have had no account list while locked, or its slot may have changed since the push.
    if(!data.accountNumber && !data.user_id) return;
    const accounts = await AccountController.getAccounts();
    const account = accounts.find(([number, {userId}]) =>
      (!data.accountNumber || number === data.accountNumber) && (!data.user_id || userId === +data.user_id)
    );
    if(account) return this.openForAccount(account[0], () => this.openPushTarget(data));
  }

  private async openPushTarget({custom, loc_key}: PushNotificationObject) {
    const managers = bindManagersToSession(rootScope.managers);
    const session = getManagersSession(managers);
    // A reaction names the person who reacted, but the story belongs to us.
    if(loc_key?.startsWith(STORY_REACTION_LOC_KEY)) {
      return hotReloadGuard.appImManager.openStoriesForPeer(rootScope.myId, +(custom?.story_id || custom?.msg_id) || undefined);
    }

    const peerId = custom?.peerId?.toPeerId();
    if(!peerId) return;
    const getPeer = async() => {
      const peer = await managers.appPeersManager.getPeer(peerId);
      if(peer?._ === 'chat' || (peer?._ === 'user' || peer?._ === 'channel') && !peer.pFlags.min) return peer;
    };
    let peer = await getPeer();
    // On a warm start the peer may already be available and no dialogs update will arrive.
    if(!peer) {
      await this.topMessagesDeferred;
      peer = await getPeer();
    }
    if(!peer || isSessionLeaving(session)) return;

    if(custom.story_id) {
      return hotReloadGuard.appImManager.openStoriesForPeer(peerId);
    }

    let threadId = custom.topic_id ? +custom.topic_id || undefined : undefined;
    if(threadId && peer._ === 'channel') {
      // the server's push has its own id of the topic, the open chat has ours
      threadId = await managers.appMessagesIdsManager.generateMessageId(threadId, peer.id);
      if(isSessionLeaving(session)) return;
    }

    let lastMsgId = +custom.msg_id || undefined;
    let monoforumThreadId = custom.monoforum_thread_id?.toPeerId();
    // * a forum's topic is found by the message
    if(lastMsgId && (threadId || peer._ !== 'channel' || !peer.pFlags.forum)) {
      const mid = await managers.appMessagesIdsManager.generateMessageId(lastMsgId, peer._ === 'channel' ? peer.id : undefined);
      const message = await managers.appMessagesManager.getMessageByPeer(peerId, mid);
      if(message) monoforumThreadId ??= await getDirectMessagesThreadId(managers, peerId, message);
      if(isSessionLeaving(session)) return;
      // * a message that has not come yet is not counted as unread either: without it the chat would open at its end
      if(message && !opensAtMessage(message, peer._ === 'channel' && !!peer.pFlags.broadcast, isOwnScheduledMessage(message, rootScope.myId))) lastMsgId = undefined;
    }

    return this.openChat({peerId, threadId, monoforumThreadId}, () => hotReloadGuard.appImManager.op({
      peer,
      lastMsgId,
      threadId,
      monoforumThreadId
    }));
  }

  private openChat(target: ChatTarget, open: () => unknown) {
    const {appImManager} = hotReloadGuard;
    const {chat} = appImManager;
    if(chat && appImManager.isSamePeer(chat, {...target, type: ChatType.Chat})) return open();
    return appImManager.leaveRecording(open);
  }

  public onPushConditionsChange = async() => {
    const needPush = this.settings.push &&
      webPushApiManager.isAvailable &&
      Notification.permission === 'granted';

    let tokenData = await webPushApiManager.getSubscription();
    if(needPush) {
      tokenData ||= await webPushApiManager.subscribe();
      if(tokenData) {
        apiManagerProxy.pushSingleManager.registerDevice(tokenData);
      }
    } else if(tokenData) {
      webPushApiManager.unsubscribe();
      apiManagerProxy.pushSingleManager.unregisterDevice(tokenData);
    }
  };

  public buildNotificationQueue(options: NotificationBuildTaskPayload) {
    // Chained timers can run as rarely as once a minute in a hidden renderer.
    return this.notificationsQueue.enqueue(() => this.buildNotification(options)).catch(() => {
      this.log.error('Could not build notification');
    });
  }

  public async buildNotification(payload: NotificationBuildTaskPayload) {
    if('story' in payload) {
      return this.buildStoryNotification(payload);
    }

    if('storyReaction' in payload) {
      return this.buildStoryReactionNotification(payload);
    }

    const {
      message,
      fwdCount,
      peerReaction,
      hideReactionSender,
      showPreview: isPreviewAllowed,
      noSound,
      ringtoneId,
      isOtherTabActive,
      accountNumber
    } = payload;
    const peerId = message.peerId;
    const initialMid = message.mid;
    const account = this.accounts.get(accountNumber);
    if(!account || peerId === undefined || initialMid === undefined) {
      return;
    }

    let mid: number = initialMid;
    const isAnyChat = peerId.isAnyChat();
    const notification: NotifyOptions = {};
    const [{peerString, peerTitle: chatTitle}, isForum = false, isBotforum = false, isBroadcast = false] = await Promise.all([
      this.getNotificationPeer(account, peerId),
      isAnyChat && account.managers.appPeersManager.isForum(peerId),
      !isAnyChat && account.managers.appPeersManager.isBotforum(peerId),
      isAnyChat && account.managers.appPeersManager.isBroadcast(peerId)
    ]);
    const self = !peerReaction && message._ === 'message' && message.pFlags.from_scheduled ?
      await account.managers.appUsersManager.getSelf() :
      undefined;
    const isScheduled = !!self && isOwnScheduledMessage(message, self.id.toPeerId());
    let notificationMessage: string;
    let wrappedMessage = false;

    const isLocked = PasscodeLockScreenController.getIsLocked();
    const showPreview = isPreviewAllowed && !isLocked;

    if(showPreview) {
      if(message._ === 'message' && message.fwd_from && fwdCount && fwdCount > 1) {
        notificationMessage = I18n.format('Notifications.Forwarded', true, [fwdCount]);
      } else {
        notificationMessage = await wrapMessageForReply({message, plain: true, managers: account.managers, compact: 'notification'});

        const emoticon = await getReactionEmoticon(account.managers, peerReaction?.reaction);
        if(emoticon && message._ === 'messageService' && message.action._ === 'messageActionGramTransfer') {
          notificationMessage = wrapGramTransferReactionText(fixEmoji(emoticon), message.action);
        } else if(emoticon) {
          const langPackKey: LangPackKey = 'Notification.Contact.Reacted';
          const args: FormatterArguments = [
            fixEmoji(emoticon),
            notificationMessage
          ];

          notificationMessage = I18n.format(langPackKey, true, args);
        } else {
          wrappedMessage = true;
        }
      }
    } else {
      notificationMessage = I18n.format('Notifications.New', true);
    }

    if(peerReaction) {
      notification.noIncrement = true;
    }

    notification.noSound = noSound || !!message.pFlags.silent;

    const peerTitleOptions = {
      plainText: true as const,
      managers: account.managers
    };

    const threadId = isForum || isBotforum ? getMessageThreadId(message, {isForum, isBotforum}) : undefined;
    const notificationFromPeerId = (peerReaction ? getPeerId(peerReaction.peer_id) : message.fromId) || peerId;
    // A bot's topic title would replace the bot's name: its topic only routes the click.
    const peerTitle = notification.title = isForum ? await getPeerTitle({...peerTitleOptions, peerId, threadId, useManagers: true}) : chatTitle;
    if(isForum) {
      notification.title += ` (${chatTitle})`;
    }

    // * a forum's reaction or forwards do not name who sent them
    const namesSender = !isScheduled && !hideReactionSender && isAnyChat && notificationFromPeerId !== peerId && (!isForum || wrappedMessage);
    if(namesSender) {
      const senderTitle = await getPeerTitle({...peerTitleOptions, peerId: notificationFromPeerId, useManagers: true});
      if(!isForum) notification.title = senderTitle + ' @ ' + notification.title;
      // * most service messages name whoever did it themselves
      else if(wrappedMessage && (message._ === 'message' || !notificationMessage.includes(senderTitle))) notificationMessage = senderTitle + ': ' + notificationMessage;
    }

    if(isScheduled) {
      notification.title = '📅 ' + (peerId === self.id.toPeerId() ? I18n.format('Notifications.Reminder', true) : notification.title);
    }

    const isDifferentAccount = accountNumber !== getCurrentAccount();

    const monoforumThreadId = await getDirectMessagesThreadId(account.managers, peerId, message);

    const opensMessage = opensAtMessage(message, isBroadcast, isScheduled);
    notification.onclick = () => this.openForAccount(accountNumber, () =>
      this.openChat({peerId, threadId, monoforumThreadId}, () => hotReloadGuard.appImManager.setInnerPeer({
        peerId, lastMsgId: opensMessage ? mid : undefined, threadId, monoforumThreadId
      }))
    );

    notification.message = notificationMessage;
    notification.key = `msg_${accountNumber}_${peerId}_${mid}`;

    if(!peerReaction) { // ! WARNING, message can be already read
      const latestMessage = await account.managers.appMessagesManager.getMessageByPeer(peerId, mid);
      if(!latestMessage || (!isScheduled && !latestMessage.pFlags.unread)) return;
      if(latestMessage.mid !== undefined) mid = latestMessage.mid;
    }

    const buildingKey = !peerReaction ? notification.key : undefined;
    buildingKey && this.buildingKeys.add(buildingKey);
    let result: boolean | undefined;
    try {
      result = await this.finishNotification({
        notification,
        account,
        accountNumber,
        isDifferentAccount,
        isOtherTabActive,
        peerId,
        peerString,
        peerTitle,
        hideContent: isLocked,
        self,
        isCancelled: buildingKey ? () => !this.buildingKeys.has(buildingKey) : undefined,
        custom: {
          msg_id: '' + mid,
          topic_id: threadId,
          monoforum_thread_id: monoforumThreadId ? '' + monoforumThreadId : undefined,
          peerId: '' + peerId
        }
      });
    } finally {
      buildingKey && this.buildingKeys.delete(buildingKey);
    }

    if(result && webPushApiManager.isAvailable && await apiManagerProxy.pushSingleManager.isRegistered()) {
      webPushApiManager.ignorePushByMid(accountNumber, peerId, mid);
    }
  }

  private async buildStoryNotification({
    story: {peerId, storyId, hideSender},
    accountNumber,
    isOtherTabActive
  }: NotificationBuildStoryTaskPayload) {
    const account = this.accounts.get(accountNumber);
    if(!account) {
      return;
    }

    const {peerString, peerTitle} = await this.getNotificationPeer(account, peerId);
    const isDifferentAccount = accountNumber !== getCurrentAccount();

    return this.finishNotification({
      notification: {
        title: hideSender ? I18n.format('Story', true) : peerTitle,
        message: I18n.format(hideSender ? 'Story.Notification.Hidden' : 'Story.Notification', true),
        key: `story_${accountNumber}_${peerId}_${storyId}`,
        noIncrement: true,
        onclick: () => {
          this.openForAccount(accountNumber, () => hotReloadGuard.appImManager.openStoriesForPeer(peerId));
        }
      },
      account,
      accountNumber,
      isDifferentAccount,
      isOtherTabActive,
      peerId,
      peerString,
      peerTitle,
      // * without the sender's name its photo or initials must not tell who it is either
      hideContent: hideSender || PasscodeLockScreenController.getIsLocked(),
      custom: {
        msg_id: '0',
        story_id: '' + storyId,
        peerId: '' + peerId
      }
    });
  }

  private async buildStoryReactionNotification({
    storyReaction: {peerId, storyId, reaction, showPreview},
    accountNumber,
    isOtherTabActive
  }: NotificationBuildStoryReactionTaskPayload) {
    const account = this.accounts.get(accountNumber);
    if(!account) {
      return;
    }

    const [{peerString, peerTitle}, emoticon, self] = await Promise.all([
      this.getNotificationPeer(account, peerId),
      getReactionEmoticon(account.managers, reaction),
      account.managers.appUsersManager.getSelf()
    ]);

    // * without a preview the notification must not tell who reacted with what
    const hideContent = !showPreview || !emoticon || PasscodeLockScreenController.getIsLocked();
    const selfPeerId = self.id.toPeerId();
    const isDifferentAccount = accountNumber !== getCurrentAccount();

    return this.finishNotification({
      notification: {
        title: hideContent ? I18n.format('Story.Notification.ReactedHiddenSender', true) : peerTitle,
        message: hideContent ?
          I18n.format('Story.Notification.ReactedHidden', true) :
          I18n.format('Story.Notification.Reacted', true, [fixEmoji(emoticon)]),
        key: `storyReaction_${accountNumber}_${peerId}_${storyId}`,
        noIncrement: true,
        onclick: () => {
          this.openForAccount(accountNumber, () => hotReloadGuard.appImManager.openStoriesForPeer(selfPeerId, storyId));
        }
      },
      account,
      accountNumber,
      isDifferentAccount,
      isOtherTabActive,
      peerId,
      peerString,
      peerTitle,
      hideContent,
      self,
      locKey: STORY_REACTION_LOC_KEY,
      custom: {
        msg_id: '0',
        story_id: '' + storyId,
        peerId: '' + selfPeerId
      }
    });
  }

  /** A click on a notification of another account than the tab shows (decided at the click, the tab may have switched since) brings the tab over to that account first, as Desktop does; a call goes on through the switch. */
  private openForAccount(accountNumber: ActiveAccountNumber, open: () => unknown) {
    const proceed = () => this.switchAndOpen(accountNumber, open);
    if(accountNumber === getCurrentAccount()) return proceed();
    // * the switch closes the chat a voice message may be recorded in
    return hotReloadGuard.appImManager.leaveRecording(proceed);
  }

  private async switchAndOpen(accountNumber: ActiveAccountNumber, open: () => unknown) {
    // * what was clicked is shown: the sign-in of an account added over the app gives way to it
    hotReloadGuard.closeAddAccount?.();
    // * a switch under way would close what opened now: the click waits its turn behind it
    if(accountNumber !== getCurrentAccount() || getAccountSwitchingTo()) {
      if(!await hotReloadGuard.switchAccount(accountNumber)) return;
    }

    return open();
  }

  private async getNotificationPeer(account: Account, peerId: PeerId) {
    const [peerString, peerTitle] = await Promise.all([
      account.managers.appPeersManager.getPeerString(peerId),
      getPeerTitle({peerId, plainText: true, managers: account.managers, useManagers: true})
    ]);

    return {peerString, peerTitle};
  }

  private async finishNotification({
    notification,
    account,
    accountNumber,
    isDifferentAccount,
    isOtherTabActive,
    peerId,
    peerString,
    peerTitle,
    hideContent,
    self,
    custom,
    locKey,
    isCancelled
  }: {
    notification: NotifyOptions,
    account: Account,
    accountNumber: ActiveAccountNumber,
    isDifferentAccount: boolean,
    isOtherTabActive?: boolean,
    peerId: PeerId,
    peerString: string,
    peerTitle: string,
    hideContent?: boolean,
    self?: User.user,
    custom: PushNotificationObject['custom'],
    locKey?: string,
    isCancelled?: () => boolean
  }) {
    const hasMoreThanOneAccount = (await AccountController.getTotalAccounts()) > 1;
    if((hasMoreThanOneAccount && isOtherTabActive) || isDifferentAccount) {
      notification.title = (notification.title || '') + ' ➜ ' + wrapUserName(self ?? await account.managers.appUsersManager.getSelf());
    }

    notification.title = wrapPlainText(notification.title || '');
    notification.tag = peerString;
    notification.silent = true;// message.pFlags.silent || false;

    if(!hideContent) {
      notification.image = await createNotificationImage(account.managers, peerId, peerTitle);
    }

    if(PasscodeLockScreenController.getIsLocked()) {
      notification.title = I18n.format('PasscodeLock.NotificationTitle', true);
      notification.message = I18n.format('PasscodeLock.NotificationDescription', true);
      notification.image = undefined;
    }

    if(isCancelled?.()) {
      return;
    }

    notification.isCancelled = isCancelled;
    return this.notify(notification, {
      custom,
      loc_key: locKey || '',
      description: '',
      loc_args: [],
      mute: '',
      random_id: 0,
      title: '',
      accountNumber
    });
  }

  private constructAndStartNotificationManagerFor(accountNumber: ActiveAccountNumber) {
    if(this.accounts.has(accountNumber)) {
      return;
    }

    const account: Account = {
      managers: createProxiedManagersForAccount(accountNumber)
    };
    this.accounts.set(accountNumber, account);
    this.multipleAccounts[1](this.accounts.size > 1);
    account.managers.apiUpdatesManager.attach();
  }

  public constructAndStartAll() {
    this.construct();

    rootScope.addEventListener('account_logged_in', ({accountNumber}) => {
      this.constructAndStartNotificationManagerFor(accountNumber);
    });

    singleInstance.addEventListener('deactivated', () => {
      this.stop();
    });

    singleInstance.addEventListener('activated', () => {
      if(this.stopped) {
        this.start();
      }
    });

    idleController.addEventListener('change', (idle) => {
      if(this.stopped) {
        return;
      }

      if(!idle) {
        if(this.appSettings.notifyAllAccounts === false) void this.updateLocalSettings();
        for(const accountNumber of this.accounts.keys()) {
          if(
            (SHOW_NOTIFICATIONS_FOR_OTHER_ACCOUNT && !apiManagerProxy.hasTabOpenFor(accountNumber)) ||
            accountNumber === getCurrentAccount()
          ) {
            this.clear(accountNumber);
          }
        }
      }

      this.toggleToggler();
    });

    this.start();
    this.log('start');

    // The first settings ping can release a click the service worker held through startup.
    webPushApiManager.start();
    this.updateLocalSettings();

    if(!this.notificationsUiSupport) {
      return false;
    }

    // * not on beforeunload: the page can ask there to be stayed on (a call), and would stay with them cleared
    try {
      if('onpagehide' in window) {
        window.addEventListener('pagehide', () => this.clear(getCurrentAccount(), true));
      }
    } catch(e) {}
  }

  public async start() {
    if(!this.stopped) {
      return;
    }

    this.stopped = false;

    for(const accountNumber of await AccountController.getAccountNumbers()) {
      this.constructAndStartNotificationManagerFor(accountNumber);
    }

    this.clearPendingNotifications(getCurrentAccount());
  }

  private onTitleInterval = async() => {
    const middleware = this.titleMiddlewareHelper.get();
    const count = await this.getNotificationsCountForAllAccountsForTitle();
    if(!middleware()) return;

    const titleChanged = this.titleChanged;
    if(titleChanged) {
      this.resetTitle(true);
    }

    if(!count || titleChanged) {
      return;
    }

    this.titleChanged = true;
    document.title = I18n.format('Notifications.Count', true, [count]);

    const canvas = document.createElement('canvas');
    canvas.width = 32 * window.devicePixelRatio;
    canvas.height = canvas.width;

    const ctx = canvas.getContext('2d');
    if(!ctx) {
      return;
    }

    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2, canvas.width / 2, 0, 2 * Math.PI, false);
    ctx.fillStyle = '#3390ec';
    ctx.fill();

    let fontSize = 24;
    let str = '' + count;
    if(count < 10) {
      fontSize = 22;
    } else if(count < 100) {
      fontSize = 20;
    } else {
      str = '99+';
      fontSize = 16;
    }

    fontSize *= window.devicePixelRatio;

    ctx.font = `700 ${fontSize}px ${FontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'white';
    ctx.fillText(str, canvas.width / 2, canvas.height * .5625);

    this.setFavicon(canvas.toDataURL());
  };

  private resetTitle(isBlink?: boolean) {
    if(!this.titleChanged) {
      return;
    }

    this.titleChanged = false;
    document.title = this.titleBackup;
    this.setFavicon();
  }

  private async toggleToggler(enable = idleController.isIdle) {
    if(!this.titleMiddlewareHelper) return;

    this.titleMiddlewareHelper.clean();
    const middleware = this.titleMiddlewareHelper.get();

    if(!enable) {
      this.resetTitle();
    } else {
      const titleInterval = await apiManagerProxy.setInterval(this.onTitleInterval, 1000);
      middleware.onClean(() => {
        apiManagerProxy.clearInterval(titleInterval);
      });
    }
  }

  private setFavicon(href?: string) {
    if(this.prevFavicon === href) {
      return;
    }

    this.prevFavicon = href;
    this.faviconElements.forEach((element, idx, arr) => {
      const link = element.cloneNode() as HTMLLinkElement;
      link.dataset.href ||= link.href;
      link.href = href ?? link.dataset.href;
      element.replaceWith(arr[idx] = link);
    });
  }

  public async notify(data: NotifyOptions, pushData: PushNotificationObject & {accountNumber: ActiveAccountNumber}) {
    this.log('notify', idleController.isIdle, this.notificationsUiSupport, this.stopped);

    if(this.stopped) {
      return;
    }

    data.image ||= NOTIFICATION_ICON_PATH;

    const idx = ++this.notificationIndex;
    const key = data.key || 'k' + idx as NotificationKey;
    this.notificationsShown[key] = true;

    if(!data.noIncrement) {
      this.addPendingNotification(key, pushData.accountNumber);
    }

    this.toggleToggler();

    const now = tsNow();
    let needsSystemSound = false;
    if(this.settings.volume > 0 && this.settings.sound && !data.noIncrement && !data.noSound) {
      const {volume} = this.settings;
      const managers = this.accounts.get(pushData.accountNumber)?.managers;
      // * iOS sets no volume from a page: the probe below would be heard in full before the ringtone
      const ringtoneId = managers && !IS_APPLE_MOBILE && data.ringtoneId;
      // * the default sound is loaded beforehand: all but silent, it tells at once, before the ringtone's file is here,
      // * whether the browser lets a sound be heard, and lets a hidden tab that has played nothing yet load the ringtone
      // * the player's own limit takes the probe for another sound: chats of different ones would cut each other off
      const isAsked = now - this.soundAskedAt >= 1000 && this.testSound(ringtoneId ? PROBE_VOLUME : volume);
      if(isAsked) this.soundAskedAt = now;
      needsSystemSound = isAsked && this.audioAssetPlayer.dropUnheard();
      if(ringtoneId && isAsked && !needsSystemSound) {
        this.playRingtone({volume, ringtoneId, managers});
      }

      if(data.tag) {
        this.soundsPlayed[data.tag] = now;
      }
    }

    if(!this.notificationsUiSupport || window.Notification?.permission !== 'granted') {
      return;
    }

    if(!this.settings.desktop) {
      if(this.vibrateSupport && !this.settings.novibrate) {
        navigator.vibrate([200, 100, 200]);
        return;
      }

      return;
    }

    const tag = data.tag ? getNotificationTag(pushData.accountNumber, data.tag) : '';
    let notification: MyNotification | undefined;
    // * closed while the service worker is waited for too (`closeShown`): by a lock, a switch
    const isCancelled = () => !this.notificationsShown[key] || !!data.isCancelled?.();
    const title = data.title || '';

    const notificationOptions: NotificationOptions & {renotify: boolean} = {
      badge: NOTIFICATION_BADGE_PATH,
      icon: data.image || '',
      body: data.message || '',
      tag,
      silent: !needsSystemSound && data.silent || false,
      renotify: needsSystemSound && !!tag, // one that takes the place of another of its tag makes no sound otherwise
      data: pushData
    };

    // * kept until the new one is shown: one that is not leaves the old one on screen, to be closed by its key. No
    // * longer than that: closing the old one after it closes the new one, which took its tag
    const replaced: NotificationKey[] = [];
    const retireReplaced = () => {
      for(const replacedKey of replaced) {
        delete this.notificationsShown[replacedKey];
      }
    };
    try {
      if(data.tag) {
        for(const key in this.notificationsShown) {
          const notification = this.notificationsShown[key as NotificationKey];
          if(typeof(notification) !== 'boolean' && notification.tag === notificationOptions.tag) {
            notification.hidden = true;
            replaced.push(key as NotificationKey);
          }
        }
      }

      notification = new Notification(title, notificationOptions);
      retireReplaced();
    } catch(e) {
      try {
        const registration = await navigator.serviceWorker.ready;
        if(isCancelled()) {
          delete this.notificationsShown[key];
          return;
        }

        await registration.showNotification(title, notificationOptions);
        retireReplaced();
        const notifications = await registration.getNotifications({tag: notificationOptions.tag});
        notification = notifications[notifications.length - 1];
      } catch(err) {
        this.log.error('creating push error', err);
      }

      if(!notification) {
        // * none found of one closed meanwhile says nothing of what the browser can show
        if(!isCancelled()) {
          this.notificationsUiSupport = false;
          webPushApiManager.setLocalNotificationsDisabled();
        }
        return;
      }
    }

    const shownNotification: MyNotification = notification;
    if(isCancelled()) {
      shownNotification.hidden = true;
      this.closeNotification(shownNotification);
      delete this.notificationsShown[key];
      return;
    }

    shownNotification.onclick = () => {
      shownNotification.close();
      this.openNotification(() => {
        appNavigationController.focus();
        this.clear(pushData.accountNumber);
        return data.onclick?.();
      });
    };
    shownNotification.onclose = () => {
      this.log('notification onclose');
      if(!shownNotification.hidden) {
        delete this.notificationsShown[key];
      }
    };

    shownNotification.show?.();
    this.notificationsShown[key] = shownNotification;
    if(!IS_MOBILE) {
      setTimeout(() => {
        this.hide(key);
      }, 8000);
    }

    return true;
  }

  public updateLocalSettings = async() => {
    webPushApiManager.setSettings({
      ...unwrap(this.settings),
      onlyAccount: this.appSettings.notifyAllAccounts === false ? getCurrentAccount() : undefined
    });
  };

  public getLocalSettings() {
    return this.settings;
  }

  private hide(key: NotificationKey) {
    const notification = this.notificationsShown[key];
    if(notification) {
      this.closeNotification(notification);
      delete this.notificationsShown[key];
    }
  }

  public soundReset(tag: string) {
    delete this.soundsPlayed[tag];
  }

  public testSound(volume: number) {
    const isPlayed = this.audioAssetPlayer.playWithThrottle({name: 'notification', volume}, 1000);
    if(isPlayed) this.cancelSound();
    return isPlayed;
  }

  /** Stops the ringtone that plays; one whose file is still coming plays nothing */
  public cancelSound() {
    ++this.soundId;
    this.ringtonePlayer?.stop();
  }

  private getRingtoneURL(managers: AppManagers, ringtoneId: DocId) {
    let promise = this.ringtoneURLs.get(ringtoneId);
    if(promise) {
      return promise;
    }

    promise = forgetFailedRequest(
      managers.appRingtonesManager.getRingtoneFile(ringtoneId).then((blob) => {
        if(!blob) {
          throw new Error('no ringtone');
        }

        // * the lock has dropped the accounts' files meanwhile
        if(this.ringtoneURLs.get(ringtoneId) !== promise) {
          throw new Error('ringtone dropped');
        }

        return this.ringtoneURLsScope.create(blob);
      }),
      () => this.ringtoneURLs.get(ringtoneId),
      () => this.ringtoneURLs.delete(ringtoneId)
    );

    this.ringtoneURLs.set(ringtoneId, promise);
    return promise;
  }

  public playRingtone({volume, ringtoneId, managers}: {volume: number, ringtoneId: DocId, managers: AppManagers}) {
    this.cancelSound();
    // * a sound asked for later plays instead of this one, should this one's file come after it
    const {soundId} = this;
    const askedAt = tsNow();
    // * its notification is hidden by the end of the delay
    const isWanted = () => soundId === this.soundId && tsNow() - askedAt <= NOTIFICATION_HIDE_DELAY;
    const playDefault = () => {
      if(isWanted()) {
        this.testSound(volume);
      }
    };
    this.getRingtoneURL(managers, ringtoneId).then((src) => {
      if(isWanted()) {
        this.audioAssetPlayer.stop();
        this.ringtonePlayer ??= new AudioAssetPlayer({ringtone: ''});
        this.ringtonePlayer.play({name: 'ringtone', src, volume}, playDefault);
      }
    }, (err: ApiError) => {
      // * the account session that asked is over (a switch of account): nothing is played over the next one
      if(err?.type !== 'MIDDLEWARE') {
        playDefault();
      }
    });
  }

  public async cancel(key: NotificationKey) {
    const notification = this.notificationsShown[key];
    this.log('cancel', key, notification);
    this.buildingKeys.delete(key);
    if(notification) {
      this.closeNotification(notification);
      delete this.notificationsShown[key];
    }

    this.queueNotificationCancel(key);
  }

  private closeNotification(notification: boolean | MyNotification) {
    try {
      if(typeof(notification) !== 'boolean' && notification.close) {
        this.log('close notification', notification);
        notification.hidden = true;
        notification.close();
      }
    } catch(e) {}
  }

  private closeShown(accountNumber?: ActiveAccountNumber) {
    for(const key in this.notificationsShown) {
      // * a key that names no account goes with any account
      const keyAccountNumber = getKeyAccountNumber(key);
      if(accountNumber && keyAccountNumber && keyAccountNumber !== accountNumber) {
        continue;
      }

      this.closeNotification(this.notificationsShown[key as NotificationKey]);
      delete this.notificationsShown[key as NotificationKey];
    }
  }

  /** @param leaving the page goes (a lock, a sign-out, a close): what any account shows goes with it, as nothing is left to close it */
  public clear = (accountNumber: ActiveAccountNumber, leaving?: boolean) => {
    this.log.warn('clear');
    const shownOf = leaving ? undefined : accountNumber;
    this.closeShown(shownOf);
    this.clearPendingNotifications(accountNumber);

    webPushApiManager.hidePushNotifications(shownOf);
  };

  public onAccountSwitch(accountNumber: ActiveAccountNumber) {
    if(this.appSettings.notifyAllAccounts === false) void this.updateLocalSettings();
    if(!this.stopped) {
      this.clear(accountNumber);
    }
  }

  /** What is shown, of every account, goes with the lock, and the worker the updates came from is going too */
  public closeForLock() {
    this.closeShown();
    webPushApiManager.hidePushNotifications();
    this.accounts.clear();
    this.multipleAccounts[1](false);
    this.soundsPlayed = {};
    this.ringtoneURLs.clear();
    this.ringtoneURLsScope.dispose();
    // * one listened to in the picker plays in a tab whose notifications are stopped too
    this.cancelSound();
    this.ringtonePlayer?.unload();
    this.stop();
    this.topMessagesDeferred = deferredPromise<void>();
  }

  /** As at the start: every account's updates are asked of the worker there is now, and it learns the push subscription */
  public openAfterLock() {
    void this.start();
    void this.onPushConditionsChange();
    // * the ping lets go of a click the service worker held while the client was locked
    void this.updateLocalSettings();
  }

  private stop() {
    if(this.stopped) {
      return;
    }

    this.log('stop');

    for(const accountNumber of this.accounts.keys()) {
      this.clear(accountNumber);
    }

    void this.toggleToggler(false);
    this.stopped = true;
  }
}

const uiNotificationsManager = new UiNotificationsManager();
MOUNT_CLASS_TO && (MOUNT_CLASS_TO.uiNotificationsManager = uiNotificationsManager);
export default uiNotificationsManager;

if(import.meta.hot) import.meta.hot.accept();
