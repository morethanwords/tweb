import {afterEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  icons: [] as Array<{container: HTMLElement}>,
  frames: null as null | Array<() => void>
}));

vi.mock('@helpers/schedulers', () => ({
  fastRaf: (callback: () => void) => mocks.frames ? mocks.frames.push(callback) : callback()
}));

vi.mock('@components/dialogElement', () => ({
  DIALOG_AVATAR_SIZES: {bigger: 54, abitbigger: 42, small: 32}
}));

vi.mock('@lib/appDialogsManager', () => ({
  default: {
    createChatList: () => document.createElement('ul'),
    addDialogNew: ({peerId}: {peerId: PeerId}) => {
      const listEl = document.createElement('li');
      listEl.dataset.peerId = String(peerId);
      const lastMessageSpan = document.createElement('span');
      const avatar = document.createElement('div');
      listEl.append(avatar, lastMessageSpan);
      return {dom: {listEl, lastMessageSpan, avatarEl: {node: avatar}}};
    }
  }
}));

vi.mock('@components/groupCall', () => ({
  GROUP_CALL_PARTICIPANT_MUTED_STATE: {UNMUTED: 0, MUTED: 1, MUTED_FOR_ME: 2, MUTED_BY_ADMIN: 3, HAND: 4, SPEAKING: 5},
  getGroupCallParticipantMutedState: () => 1,
  getColorByMutedState: () => '#000'
}));

vi.mock('@components/groupCall/participantMutedIcon', () => ({
  default: class GroupCallParticipantMutedIconMock {
    public container = document.createElement('span');
    public destroy = vi.fn();
    public setState = vi.fn();

    constructor() {
      this.container.classList.add('muted-icon');
      mocks.icons.push(this);
    }
  }
}));

vi.mock('@components/groupCall/participantStatus', () => ({
  default: class GroupCallParticipantStatusElementMock {
    public container = document.createElement('span');
    public setState = vi.fn();
  }
}));

vi.mock('@lib/langPack', async(importOriginal) => ({
  ...(await importOriginal<typeof import('@lib/langPack')>()),
  i18n: (key: string) => {
    const span = document.createElement('span');
    span.dataset.key = key;
    return span;
  }
}));

import GroupCallParticipantsList from '@components/groupCall/participantsList';
import * as mockedDialogs from '@lib/appDialogsManager';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {getPendingInviteStatusLangKey} from '@components/groupCall/pendingInvites';
import type {GroupCallPendingInvite} from '@lib/calls/pendingInvites';

registerHotReloadGuard({
  appDialogsManager: (mockedDialogs as any).default
});

const participant = (userId: number, date: number) => ({
  _: 'groupCallParticipant',
  date,
  peer: {_: 'peerUser', user_id: userId},
  pFlags: {},
  source: userId
}) as any;

const invite = (peerId: number, calling: boolean): GroupCallPendingInvite => ({
  peerId: peerId as PeerId,
  calling,
  canStopCalling: calling,
  canDiscard: true
});

function makeList() {
  const instance = {
    accountNumber: 1,
    getParticipantRow: vi.fn(async(peerId: PeerId): Promise<any> => undefined),
    isMemberWithAccess: vi.fn((peerId: PeerId) => peerId === (30 as PeerId)),
    isSpeaking: vi.fn(() => true),
    getAudioLevel: vi.fn(() => 1)
  };
  const list = new GroupCallParticipantsList(instance as any);
  return {list, instance};
}

async function addParticipant(list: GroupCallParticipantsList, userId: number, date: number) {
  list.setParticipant(userId as PeerId, participant(userId, date));
  await list.add(userId as PeerId);
}

const rowOrder = (list: GroupCallParticipantsList) => Array.from(list.list.children, (row) => +(row as HTMLElement).dataset.peerId);
const row = (list: GroupCallParticipantsList, peerId: number) => list.list.querySelector<HTMLElement>(`[data-peer-id="${peerId}"]`);
const statusKey = (list: GroupCallParticipantsList, peerId: number) => row(list, peerId).querySelector<HTMLElement>('[data-key]')?.dataset.key;

afterEach(() => {
  mocks.icons.length = 0;
  mocks.frames = null;
});

describe('a group call\'s invitations in its list', () => {
  it('says calling... while ringing and invited otherwise', () => {
    expect(getPendingInviteStatusLangKey({calling: true})).toBe('VoiceChat.Status.Calling');
    expect(getPendingInviteStatusLangKey({calling: false})).toBe('VoiceChat.Status.Invited');
  });

  it('lists them after the participants and the chain-only members, in the order they were made', async() => {
    const {list} = makeList();
    await addParticipant(list, 10, 5);
    await addParticipant(list, 20, 9);
    // a chain-only member: `date: 0`
    await addParticipant(list, 30, 0);
    await list.setPendingInvites([invite(41, false), invite(40, true)]);

    expect(rowOrder(list)).toEqual([20, 10, 30, 41, 40]);
    expect(statusKey(list, 41)).toBe('VoiceChat.Status.Invited');
    expect(statusKey(list, 40)).toBe('VoiceChat.Status.Calling');
    list.destroy();
  });

  it('gives an invitation a still icon instead of the microphone, and no waves', async() => {
    const {list, instance} = makeList();
    await list.setPendingInvites([invite(40, true)]);
    list.refreshState(40 as PeerId);

    const pendingRow = row(list, 40);
    expect(mocks.icons).toHaveLength(0);
    expect(pendingRow.querySelector('.muted-icon')).toBeNull();
    expect(pendingRow.querySelector('.group-call-participant-pending-icon')).not.toBeNull();
    expect(pendingRow.querySelector('canvas')).toBeNull();
    expect(pendingRow.classList.contains('is-pending')).toBe(true);
    // nothing about a participant is asked for an invitation's row
    expect(instance.getParticipantRow).not.toHaveBeenCalled();
    expect(list.isPendingRow(40 as PeerId)).toBe(true);
    list.destroy();
  });

  it('gives nobody in the call an invitation\'s row', async() => {
    const {list} = makeList();
    await addParticipant(list, 10, 5);
    await list.setPendingInvites([invite(10, true), invite(40, false)]);

    expect(rowOrder(list)).toEqual([10, 40]);
    expect(list.isPendingRow(10 as PeerId)).toBe(false);
    expect(mocks.icons).toHaveLength(1);
    list.destroy();
  });

  it('follows the invitations as they stop ringing and go', async() => {
    const {list} = makeList();
    await list.setPendingInvites([invite(40, true), invite(41, true)]);
    await list.setPendingInvites([invite(40, false), invite(41, true)]);
    expect(statusKey(list, 40)).toBe('VoiceChat.Status.Invited');
    expect(statusKey(list, 41)).toBe('VoiceChat.Status.Calling');

    await list.setPendingInvites([invite(41, true)]);
    expect(rowOrder(list)).toEqual([41]);
    expect(list.has(40 as PeerId)).toBe(false);
    list.destroy();
  });

  it('lets a participant\'s row take an invitation\'s place', async() => {
    const {list} = makeList();
    await list.setPendingInvites([invite(40, true)]);
    list.delete(40 as PeerId, true);
    await addParticipant(list, 40, 7);

    expect(list.isPendingRow(40 as PeerId)).toBe(false);
    expect(row(list, 40).querySelector('.muted-icon')).not.toBeNull();
    // the instance's stale word gives them no invitation's row back
    await list.setPendingInvites([invite(40, true)]);
    expect(list.isPendingRow(40 as PeerId)).toBe(false);
    list.destroy();
  });

  it('shows an invitation made for someone who left before their row was taken down', async() => {
    const {list} = makeList();
    await addParticipant(list, 10, 5);
    mocks.frames = [];
    list.delete(10 as PeerId);
    await list.setPendingInvites([invite(10, true)]);
    await Promise.resolve();
    mocks.frames.splice(0).forEach((callback) => callback());
    mocks.frames = null;

    expect(list.isPendingRow(10 as PeerId)).toBe(true);
    list.destroy();
  });

  it('shows the invitation it held back when the participant leaves', async() => {
    const {list} = makeList();
    await addParticipant(list, 10, 5);
    await list.setPendingInvites([invite(10, true)]);
    expect(list.isPendingRow(10 as PeerId)).toBe(false);
    list.delete(10 as PeerId);
    await Promise.resolve();

    expect(list.isPendingRow(10 as PeerId)).toBe(true);
    list.destroy();
  });
});
