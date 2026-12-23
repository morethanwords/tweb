import {toast, toastNew} from '@components/toast';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import groupCallsController from '@lib/calls/groupCallsController';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import {i18n, LangPackKey} from '@lib/langPack';

export type ConferenceInviteOutcome =
  | 'invited'
  | 'alreadyIn'
  | 'privacyRestricted'
  | 'kicked'
  | 'failed';

export type ConferenceInviteResult = Record<ConferenceInviteOutcome, PeerId[]>;

const ERROR_OUTCOMES: {[type: string]: ConferenceInviteOutcome} = {
  'USER_PRIVACY_RESTRICTED': 'privacyRestricted',
  'USER_ALREADY_PARTICIPANT': 'alreadyIn',
  'USER_WAS_KICKED': 'kicked'
};

/** GROUPCALL_FORBIDDEN: the rejoin is owned by the instance's pollers, so the invite is reported failed and the user retries once the call recovered. */
export function classifyConferenceInviteError(error: unknown): ConferenceInviteOutcome {
  return ERROR_OUTCOMES[(error as ApiError)?.type] || 'failed';
}

export function createConferenceInviteResult(): ConferenceInviteResult {
  return {
    invited: [],
    alreadyIn: [],
    privacyRestricted: [],
    kicked: [],
    failed: []
  };
}

export async function inviteConferenceParticipants(
  peerIds: PeerId[],
  options: {
    isAlive?: () => boolean,
    conference?: GroupCallInstance,
    video?: (peerId: PeerId) => boolean
  } = {}
): Promise<ConferenceInviteResult> {
  const {isAlive, video, conference} = options;
  const settled = await Promise.allSettled(peerIds.map((peerId) => {
    return groupCallsController.inviteConferenceParticipant(peerId.toUserId(), video?.(peerId), conference);
  }));

  if(isAlive && !isAlive()) {
    return createConferenceInviteResult();
  }

  const result = createConferenceInviteResult();
  settled.forEach((outcome, index) => {
    const peerId = peerIds[index];
    if(outcome.status === 'fulfilled') {
      result.invited.push(peerId);
      return;
    }

    const bucket = classifyConferenceInviteError(outcome.reason);
    if(bucket === 'failed') {
      console.error('invite conference participant failed', outcome.reason, peerId);
    }

    result[bucket].push(peerId);
  });

  return result;
}

export async function inviteVideoChatParticipants(
  instance: Pick<GroupCallInstance, 'id' | 'managers'>,
  peerIds: PeerId[],
  options: {isAlive?: () => boolean} = {}
): Promise<ConferenceInviteResult> {
  let invited: UserId[] = [];
  try {
    invited = await instance.managers.appGroupCallsManager.inviteToGroupCall(
      instance.id,
      peerIds.map((peerId) => peerId.toUserId())
    );
  } catch(err) {
    console.error('invite video chat participants failed', err);
  }

  const result = createConferenceInviteResult();
  if(options.isAlive && !options.isAlive()) {
    return result;
  }

  const invitedSet = new Set(invited);
  peerIds.forEach((peerId) => {
    result[invitedSet.has(peerId.toUserId()) ? 'invited' : 'failed'].push(peerId);
  });

  return result;
}

export type GroupCallInviteKind = 'conference' | 'videoChat';

type OutcomeLangKeys = Partial<{[outcome in ConferenceInviteOutcome]: [user: LangPackKey, many: LangPackKey]}>;
const OUTCOME_LANG_KEYS: {[kind in GroupCallInviteKind]: OutcomeLangKeys} = {
  conference: {
    invited: ['ConferenceCall.Invite.Done', 'ConferenceCall.Invite.DoneMany'],
    alreadyIn: ['ConferenceCall.Invite.Already', 'ConferenceCall.Invite.AlreadyMany'],
    // the buckets stay apart because the server tells them apart, not the phrasing
    privacyRestricted: ['ConferenceCall.Invite.Fail', 'ConferenceCall.Invite.FailMany'],
    kicked: ['ConferenceCall.Invite.Kicked', 'ConferenceCall.Invite.KickedMany'],
    failed: ['ConferenceCall.Invite.Fail', 'ConferenceCall.Invite.FailMany']
  },
  videoChat: {
    invited: ['VoipGroupInvitedUser', 'VoiceChat.Invite.DoneMany']
  }
};

const OUTCOME_ORDER: ConferenceInviteOutcome[] = [
  'invited',
  'alreadyIn',
  'privacyRestricted',
  'kicked',
  'failed'
];

export async function composeConferenceInviteToast(
  result: ConferenceInviteResult,
  kind: GroupCallInviteKind = 'conference'
): Promise<DocumentFragment | undefined> {
  const langKeys = OUTCOME_LANG_KEYS[kind];
  const lines = await Promise.all(OUTCOME_ORDER.map(async(outcome) => {
    const peerIds = result[outcome];
    if(!peerIds.length || !langKeys[outcome]) {
      return;
    }

    const [userKey, manyKey] = langKeys[outcome];
    return peerIds.length === 1 ?
      i18n(userKey, [await wrapPeerTitle({peerId: peerIds[0], onlyFirstName: true})]) :
      i18n(manyKey, [peerIds.length]);
  }));

  const elements = lines.filter(Boolean);
  if(!elements.length) {
    return;
  }

  const fragment = document.createDocumentFragment();
  elements.forEach((element) => {
    const line = document.createElement('div');
    line.append(element);
    fragment.append(line);
  });

  return fragment;
}

export async function showConferenceInviteResultToast(
  result: ConferenceInviteResult,
  kind: GroupCallInviteKind = 'conference'
) {
  const content = await composeConferenceInviteToast(result, kind);
  if(content) {
    toast(content);
  } else if(OUTCOME_ORDER.some((outcome) => result[outcome].length)) {
    toastNew({langPackKey: 'Error.AnError'});
  }
}

/** `isAlive`: whether the call is still the one the people were picked for. */
export async function inviteIntoGroupCall(
  instance: GroupCallInstance,
  kind: GroupCallInviteKind,
  peerIds: PeerId[],
  isAlive: () => boolean
) {
  const result = kind === 'conference' ?
    await inviteConferenceParticipants(peerIds, {isAlive, conference: instance}) :
    await inviteVideoChatParticipants(instance, peerIds, {isAlive});
  if(!isAlive()) return;

  await showConferenceInviteResultToast(result, kind);
}
