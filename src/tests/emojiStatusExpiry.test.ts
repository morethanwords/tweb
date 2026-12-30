import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {EmojiStatus, User} from '@layer';
import {AppChatsManager} from '@appManagers/appChatsManager';
import noop from '@helpers/noop';
import deferredPromise from '@helpers/cancellablePromise';
import EventListenerBase from '@helpers/eventListenerBase';
import {oneDayInSeconds, oneHourInSeconds} from '@lib/constants';
import {SERVER_NOW, makeTimeManager} from '@/tests/helpers/deviceClock';
import {makeContactUser, makeUser, makeUserSavingManager, startWithStoredUsers, stubPeerSaving} from '@/tests/helpers/contactsManager';
import {makeGiftsManager, makeUniqueGift} from '@/tests/helpers/giftsManager';
import {catchUpdates} from '@/tests/helpers/startManager';

// An emoji status set "until" a time is not taken off by the server when the time runs out and no update comes: the
// client takes it off itself (desktop keeps a wait per peer), or the status stays beside the name for good. `until` is
// the server's time: nothing runs out before the server has checked this device's clock, and a change of the offset
// counts the waits again.

const USER_ID = 10 as UserId;
const NOW = new Date(SERVER_NOW * 1000);
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

const nowSeconds = () => Math.floor(NOW.getTime() / 1000);

/** The account's clock: its offset, when the server has checked it, and the offset's changes */
function makeClock(serverOffset: number, checked = true) {
  const timeManager = makeTimeManager(serverOffset);
  const synced = deferredPromise<void>();
  if(checked) synced.resolve();
  const events = new EventListenerBase<{
    server_time_offset: (timeOffset: number) => void,
    connection_status_change: () => void,
    state_synchronized: () => void
  }>();
  return {
    timeManager,
    apiUpdatesManager: {isInitialSync: () => !synced.isFulfilled, whenInitialSynced: () => synced},
    addEventListener: events.addEventListener.bind(events),
    /** The first difference after the start is applied: the server has taken requests sent by this clock */
    check: () => synced.resolve(),
    /** The network came back */
    connected: () => events.dispatchEvent('connection_status_change'),
    /** The account caught up with the server */
    synchronized: () => events.dispatchEvent('state_synchronized'),
    /** A new offset: read from the disk, or the server's correction */
    change: (timeOffset: number) => {
      timeManager.timeOffset = timeOffset;
      events.dispatchEvent('server_time_offset', timeOffset);
    }
  };
}

function setup(serverOffset = 0, checked = true) {
  const made = makeUserSavingManager();
  const clock = makeClock(serverOffset, checked);
  // * what the gifts are told of the gift worn as the status
  const onSelfWornGiftChanged = vi.fn();
  Object.assign(made.manager as any, {
    timeManager: clock.timeManager,
    apiUpdatesManager: clock.apiUpdatesManager,
    appGiftsManager: {onSelfWornGiftChanged},
    appStoriesManager: {saveApiPeerStories: noop},
    appProfileManager: {reloadCachedFullUser: vi.fn()}
  });
  Object.assign((made.manager as any).rootScope, {addEventListener: clock.addEventListener});
  return {...made, clock, onSelfWornGiftChanged};
}

/** As the app starts: the users kept on disk saved, the server's updates listened to (`after`) */
async function start(stored: User.user[], serverOffset = 0, checked = true) {
  const made = setup(serverOffset, checked);
  const manager = made.manager as any;
  const updates = catchUpdates();
  manager.apiUpdatesManager = {
    ...manager.apiUpdatesManager,
    updatesState: {},
    addMultipleEventsListeners: updates.addMultipleEventsListeners
  };
  await startWithStoredUsers(manager, stored);
  return {...made, onUpdate: updates.dispatch};
}

function timedStatus(until: number): EmojiStatus.emojiStatus {
  return {_: 'emojiStatus', document_id: '5', until};
}

/** A gift worn as the status; gifts of one model show the same emoji (`document_id`) */
function collectible(slug: string, until?: number): EmojiStatus.emojiStatusCollectible {
  return {
    _: 'emojiStatusCollectible',
    collectible_id: slug,
    document_id: '5',
    title: 'Gift',
    slug,
    pattern_document_id: '6',
    center_color: 0,
    edge_color: 0,
    pattern_color: 0,
    text_color: 0,
    until
  };
}

function userWithStatus(until: number): User.user {
  return {...makeUser(USER_ID, 'Anna'), emoji_status: timedStatus(until)};
}

/** The signed-in user, with the status given */
function selfWithStatus(emoji_status?: EmojiStatus): User.user {
  return {...makeUser(USER_ID, 'Anna'), pFlags: {self: true}, emoji_status};
}

describe('an emoji status with an end', () => {
  it('a new badge or name does not show a contact with a hidden last seen as online', async() => {
    const contact = makeContactUser(USER_ID, 'Anna');
    contact.pFlags.premium = true;
    contact.status = {_: 'userStatusRecently', pFlags: {}};
    const {manager, onUpdate, dispatchEvent} = await start([contact]);
    const emojiStatus = timedStatus(nowSeconds() + oneHourInSeconds);

    onUpdate({_: 'updateUserEmojiStatus', user_id: USER_ID, emoji_status: emojiStatus});

    expect(manager.getUser(USER_ID).emoji_status).toEqual(emojiStatus);
    expect(dispatchEvent).toHaveBeenCalledWith('peer_title_edit', {peerId: USER_ID.toPeerId(false)});
    expect(manager.getUserStatus(USER_ID)).toMatchObject({_: 'userStatusRecently'});

    onUpdate({_: 'updateUserName', user_id: USER_ID, first_name: 'Ann', last_name: '', usernames: []});
    expect(manager.getUserStatus(USER_ID)).toMatchObject({_: 'userStatusRecently'});
  });

  it.each([
    ['this device\'s clock', 0],
    ['the server\'s clock an hour ahead', oneHourInSeconds]
  ])('is shown until it runs out by the server\'s clock and taken off then, the name told to redraw (%s)', async(_, serverOffset) => {
    const {manager, dispatchEvent} = setup(serverOffset);
    manager.saveApiUser(userWithStatus(nowSeconds() + serverOffset + 60));
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();

    await vi.advanceTimersByTimeAsync(59_000);
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();

    await vi.advanceTimersByTimeAsync(2_000);
    expect(manager.getUser(USER_ID).emoji_status).toBeUndefined();
    expect(dispatchEvent).toHaveBeenCalledWith('peer_title_edit', {peerId: USER_ID.toPeerId(false)});
  });

  it('that has run out already is not kept once the clock is checked', async() => {
    const {manager} = setup();
    manager.saveApiUser(userWithStatus(nowSeconds() - 1));
    await vi.advanceTimersByTimeAsync(0);

    expect(manager.getUser(USER_ID).emoji_status).toBeUndefined();
  });

  it('read from disk is kept till the server has checked the clock, whatever offset was kept with it', async() => {
    // * the device's clock was set an hour back since the last run, so the offset kept on disk is an hour off; the
    // * status has 10 minutes left
    const {manager, clock} = await start([userWithStatus(nowSeconds() + 600)], oneHourInSeconds, false);
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();
    // * told to whoever listens as it is read
    clock.change(oneHourInSeconds);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();

    // * the server corrects it, and the first difference comes
    clock.change(0);
    clock.check();
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();

    await vi.advanceTimersByTimeAsync(597_000);
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(manager.getUser(USER_ID).emoji_status).toBeUndefined();
  });

  it('runs out at once when the server tells a clock by which its end has come', async() => {
    const {manager, clock} = setup();
    manager.saveApiUser(userWithStatus(nowSeconds() + 600));
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();

    clock.change(oneHourInSeconds);
    expect(manager.getUser(USER_ID).emoji_status).toBeUndefined();
  });

  it('waits longer when the server tells a clock behind this one', async() => {
    const {manager, clock} = setup();
    manager.saveApiUser(userWithStatus(nowSeconds() + 60));
    await vi.advanceTimersByTimeAsync(0);

    clock.change(-oneHourInSeconds);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();
    await vi.advanceTimersByTimeAsync(oneHourInSeconds * 1000);
    expect(manager.getUser(USER_ID).emoji_status).toBeUndefined();
  });

  it('replaced by one with no end is not taken off by the old end', async() => {
    const {manager} = setup();
    manager.saveApiUser(userWithStatus(nowSeconds() + 60));
    manager.saveApiUser({...makeUser(USER_ID, 'Anna'), emoji_status: {_: 'emojiStatus', document_id: '6'}});

    await vi.advanceTimersByTimeAsync(120_000);
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();
  });

  it('of the signed-in user tells the gifts they no longer wear it', async() => {
    const {manager, dispatchEvent, onSelfWornGiftChanged} = setup();
    manager.saveApiUser(selfWithStatus(collectible('gift-1', nowSeconds() + 60)));

    await vi.advanceTimersByTimeAsync(61_000);
    expect(onSelfWornGiftChanged).toHaveBeenCalledWith('gift-1', undefined);
    expect(dispatchEvent).toHaveBeenCalledWith('emoji_status_change');
  });

  it('of the signed-in user that comes in an update after its end is not worn', async() => {
    // * a collectible put on for an hour on another device, while this one was away for longer; the clock is checked
    const self = selfWithStatus();
    const {manager, onUpdate, onSelfWornGiftChanged} = await start([self]);

    onUpdate({_: 'updateUserEmojiStatus', user_id: USER_ID, emoji_status: collectible('gift-1', nowSeconds() - 60)});

    expect(manager.getUser(USER_ID).emoji_status).toBeUndefined();
    await vi.advanceTimersByTimeAsync(0);
    expect(onSelfWornGiftChanged).not.toHaveBeenCalled();
  });

  it('of the signed-in user, saved whole after its end before its wait is over, tells the gifts it is not worn', async() => {
    const {manager, onSelfWornGiftChanged} = setup();
    const self = (until: number) => selfWithStatus(collectible('gift-1', until));
    const until = nowSeconds() + 60;
    manager.saveApiUser(self(until));
    await vi.advanceTimersByTimeAsync(0);

    // * the device slept past the end: its wait has not fired yet when the user comes again
    vi.setSystemTime(NOW.getTime() + 120_000);
    manager.saveApiUser(self(until));

    expect(manager.getUser(USER_ID).emoji_status).toBeUndefined();
    expect(onSelfWornGiftChanged).toHaveBeenCalledWith('gift-1', undefined);
  });

  it('held back by the device\'s sleep is not held past the sync that follows the waking', async() => {
    const {manager, clock} = setup();
    manager.saveApiUser(userWithStatus(nowSeconds() + 60));
    await vi.advanceTimersByTimeAsync(0);

    // * the device slept for two minutes, and its timers with it
    vi.setSystemTime(NOW.getTime() + 120_000);
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();
    clock.synchronized();
    expect(manager.getUser(USER_ID).emoji_status).toBeUndefined();
  });

  it('is not taken off early by the device\'s clock set ahead while the app runs, on the network coming back', async() => {
    const {manager, clock} = setup();
    manager.saveApiUser(userWithStatus(nowSeconds() + oneHourInSeconds));
    await vi.advanceTimersByTimeAsync(0);

    // * set two hours ahead by hand: the server has not said so yet
    vi.setSystemTime(NOW.getTime() + 2 * oneHourInSeconds * 1000);
    clock.connected();
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();
  });

  it('a wait longer than a timer can hold is made in steps', async() => {
    const {manager} = setup();
    manager.saveApiUser(userWithStatus(nowSeconds() + 40 * oneDayInSeconds));

    await vi.advanceTimersByTimeAsync(39 * oneDayInSeconds * 1000);
    expect(manager.getUser(USER_ID).emoji_status).toBeDefined();
    await vi.advanceTimersByTimeAsync(2 * oneDayInSeconds * 1000);
    expect(manager.getUser(USER_ID).emoji_status).toBeUndefined();
  });
});

describe('the gift the signed-in user wears as their status', () => {
  it('is told to the gifts when it changes for another of the same model', () => {
    const {manager, onSelfWornGiftChanged} = setup();
    const self = (slug: string) => selfWithStatus(collectible(slug));
    manager.saveApiUser(self('gift-1'));
    manager.saveApiUser(self('gift-2'));

    expect(onSelfWornGiftChanged).toHaveBeenCalledWith('gift-1', 'gift-2');
  });

  it('shows as worn on a gift opened by its link before any list of gifts was loaded', () => {
    const self = selfWithStatus(collectible('gift-1'));
    const gifts = makeGiftsManager(USER_ID.toPeerId(false), {appUsersManager: {getSelf: () => self}});

    expect(gifts.wrapGift(makeUniqueGift('gift-1')).isWearing).toBe(true);
    expect(gifts.wrapGift(makeUniqueGift('gift-2')).isWearing).toBe(false);
  });
});

describe('a channel\'s emoji status with an end', () => {
  it('is taken off when it runs out, the title told to redraw', async() => {
    const clock = makeClock(0);
    const manager = new AppChatsManager();
    Object.assign(manager as any, {
      timeManager: clock.timeManager,
      apiUpdatesManager: clock.apiUpdatesManager,
      rootScope: {addEventListener: clock.addEventListener},
      peersStorage: {requestPeer: vi.fn(), releasePeer: vi.fn()},
      appUsersManager: {setUsernameToCache: () => false},
      appStoriesManager: {saveApiPeerStories: noop}
    });
    const dispatchEvent = stubPeerSaving(manager);
    manager.clear(true);

    const channelId = 100 as ChatId;
    manager.saveApiChat({
      _: 'channel',
      id: channelId,
      title: 'News',
      pFlags: {broadcast: true},
      emoji_status: timedStatus(nowSeconds() + 60)
    } as any);
    await vi.advanceTimersByTimeAsync(0);
    expect((manager.getChat(channelId) as any).emoji_status).toBeDefined();

    await vi.advanceTimersByTimeAsync(61_000);
    expect((manager.getChat(channelId) as any).emoji_status).toBeUndefined();
    expect(dispatchEvent).toHaveBeenCalledWith('peer_title_edit', {peerId: channelId.toPeerId(true)});
  });
});
