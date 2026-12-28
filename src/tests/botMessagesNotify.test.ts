import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppNotificationsManager} from '@appManagers/appNotificationsManager';
import type {BotMessagesNotify} from '@config/state';
import flushTimers from '@/tests/helpers/flushTimers';
import '@helpers/peerIdPolyfill';

const GROUP_ID = (100 as ChatId).toPeerId(true);
const PERSON_ID = (1 as UserId).toPeerId(false);
const BOT_ID = (2 as UserId).toPeerId(false);
const TOPIC_ID = 7;

function createStand({muted = false, notify, saved = {}}: {
  muted?: boolean,
  notify?: BotMessagesNotify,
  saved?: Record<string, BotMessagesNotify>
} = {}) {
  const pushToState = vi.fn();
  const notifications = new AppNotificationsManager() as any;
  notifications.appStateManager = {pushToState};
  notifications.botMessagesNotify = saved;
  if(notify) notifications.setBotMessagesNotify({peerId: GROUP_ID}, notify);

  const notifyAboutMessage = vi.fn();
  const manager = new AppMessagesManager() as any;
  Object.assign(manager, {
    appNotificationsManager: notifications,
    appPeersManager: {isBot: (peerId: PeerId) => peerId === BOT_ID},
    apiUpdatesManager: {isInitialSync: () => false, shouldWaitForSync: () => false},
    getNotifyPeerSettings: () => Promise.resolve({muted}),
    getInboxReadMaxId: () => 0,
    getMessageForumThreadId: (): undefined => undefined,
    notifyAboutMessage
  });

  let mid = 0;
  const receive = (fromId: PeerId, fields: {mentioned?: true, fwd_from?: any, threadId?: number} = {}) => {
    const {mentioned, threadId, ...rest} = fields;
    const message = {_: 'message', mid: ++mid, peerId: GROUP_ID, fromId, pFlags: {unread: true, mentioned}, ...rest};
    manager.queueNotification(message, threadId ? `${GROUP_ID}_${threadId}` : GROUP_ID, threadId);
    return message;
  };
  const sendScheduled = () => {
    const message = {_: 'message', mid: ++mid, peerId: GROUP_ID, fromId: PERSON_ID, pFlags: {out: true, from_scheduled: true}};
    manager.queueNotification(message, GROUP_ID, undefined, true);
    return message;
  };
  const getNotified = async() => {
    await flushTimers();
    return notifyAboutMessage.mock.calls.map(([message]) => message);
  };

  return {notifications, pushToState, notifyAboutMessage, receive, sendScheduled, getNotified};
}

describe('the setting', () => {
  test('is kept by chat and topic, a topic without its own takes the chat\'s', () => {
    const {notifications, pushToState} = createStand();
    const topic = {peerId: GROUP_ID, threadId: TOPIC_ID};
    expect(notifications.getBotMessagesNotify(topic)).toBeUndefined();

    notifications.setBotMessagesNotify({peerId: GROUP_ID}, 'off');
    expect(notifications.getBotMessagesNotify(topic)).toBe('off');
    notifications.setBotMessagesNotify(topic, 'on');
    expect(notifications.getBotMessagesNotify(topic)).toBe('on');
    expect(notifications.getBotMessagesNotify({peerId: GROUP_ID})).toBe('off');
    expect(pushToState).toHaveBeenLastCalledWith('botMessagesNotify', {[GROUP_ID]: 'off', [`${GROUP_ID}_${TOPIC_ID}`]: 'on'});

    notifications.setBotMessagesNotify(topic, undefined);
    notifications.setBotMessagesNotify({peerId: GROUP_ID}, undefined);
    expect(pushToState).toHaveBeenLastCalledWith('botMessagesNotify', {});
  });
});

describe('notifications of a chat with its own', () => {
  test('without the setting the last message notifies, whoever it is from', async() => {
    const {receive, getNotified} = createStand();
    receive(PERSON_ID);
    const last = receive(BOT_ID);
    expect(await getNotified()).toEqual([last]);
  });

  test('turned off for bots: a bot is silent and does not take the place of a person', async() => {
    const {receive, getNotified} = createStand({notify: 'off'});
    const person = receive(PERSON_ID);
    receive(BOT_ID);
    expect(await getNotified()).toEqual([person]);
  });

  test('turned off for bots: nothing at all from a bot alone, but its mention gets through', async() => {
    const silent = createStand({notify: 'off'});
    silent.receive(BOT_ID);
    expect(await silent.getNotified()).toEqual([]);

    const mentioning = createStand({notify: 'off'});
    const mention = mentioning.receive(BOT_ID, {mentioned: true});
    expect(await mentioning.getNotified()).toEqual([mention]);
  });

  test('turned on for bots: a muted chat notifies of a bot, not of a person', async() => {
    const {receive, getNotified, notifyAboutMessage} = createStand({muted: true, notify: 'on'});
    const bot = receive(BOT_ID, {fwd_from: {_: 'messageFwdHeader'}});
    receive(PERSON_ID);
    expect(await getNotified()).toEqual([bot]);
    expect(notifyAboutMessage.mock.calls[0][1].fwdCount).toBe(1);
  });

  test('a muted chat without the setting stays silent', async() => {
    const {receive, getNotified} = createStand({muted: true});
    receive(BOT_ID);
    receive(PERSON_ID);
    expect(await getNotified()).toEqual([]);
  });

  test('one\'s own scheduled message is told of whatever is set for bots, and takes the place of none', async() => {
    const off = createStand({notify: 'off'});
    const scheduled = off.sendScheduled();
    off.receive(BOT_ID);
    expect(await off.getNotified()).toEqual([scheduled]);

    const on = createStand({muted: true, notify: 'on'});
    const bot = on.receive(BOT_ID);
    const scheduledInMuted = on.sendScheduled();
    on.receive(PERSON_ID);
    expect(await on.getNotified()).toEqual([scheduledInMuted, bot]);
    expect(on.notifyAboutMessage.mock.calls.map(([, {notifySettings}]) => !!notifySettings.soundOff)).toEqual([true, false]);
  });

  test('a topic goes by its own setting', async() => {
    const {receive, getNotified} = createStand({notify: 'off', saved: {[`${GROUP_ID}_${TOPIC_ID}`]: 'on'}});
    const inTopic = receive(BOT_ID, {threadId: TOPIC_ID});
    receive(BOT_ID);
    expect(await getNotified()).toEqual([inTopic]);
  });
});
