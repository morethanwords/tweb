/**
 * Who a call has invited and is not in it yet - tdesktop's `Data::Session::_invitedToCallUsers`
 * (data_session.cpp:1605) with the outgoing invitation messages `Calls::Instance` keeps beside it
 * (calls_instance.cpp:1052). Kept apart from the call's participants, their count, sources and media: a row
 * here is only "invited" or "calling...", and goes once the person joins.
 *
 * - a legacy video chat registers every user it asks the server to invite, before asking, as invited;
 * - a conference registers a user the server took an invitation for as calling, with the outgoing invitation
 *   message(s) of the answer, before the answer's updates are applied; the 1-on-1's other side, carried into
 *   the conference made from it, as calling with no message;
 * - an edit of an outgoing invitation message (declined, missed, answered) turns calling into invited; its
 *   deletion removes the row. Nothing expires by the clock.
 */

import type {GroupCallId} from '@appManagers/appGroupCallsManager';
import deepEqual from '@helpers/object/deepEqual';

export type GroupCallPendingInviteEntry = {
  peerId: PeerId,
  calling: boolean,
  /** The outgoing invitation messages of a conference (server ids of the private chat with `peerId`). */
  outgoingMessageIds: number[]
};

export type GroupCallPendingInvitesSnapshot = {
  groupCallId: GroupCallId,
  /** Grows with every change of any call: a later snapshot of a call always has a greater one. */
  revision: number,
  invites: GroupCallPendingInviteEntry[]
};

/** A pending row as the call's screen shows it (GroupCallInstance.getPendingInvites). */
export type GroupCallPendingInvite = {
  peerId: PeerId,
  calling: boolean,
  /** "Stop calling": a conference still calling them through an invitation message. */
  canStopCalling: boolean,
  /** "Discard invite": a conference that sent them an invitation message. */
  canDiscard: boolean
};

export function toGroupCallPendingInvite(entry: GroupCallPendingInviteEntry, isConference: boolean): GroupCallPendingInvite {
  const hasMessages = isConference && entry.outgoingMessageIds.length > 0;
  return {
    peerId: entry.peerId,
    calling: entry.calling,
    canStopCalling: hasMessages && entry.calling,
    canDiscard: hasMessages
  };
}

type CallInvites = {
  groupCallId: GroupCallId,
  entries: Map<PeerId, GroupCallPendingInviteEntry>
};

export default class PendingInvitesStore {
  private calls = new Map<string, CallInvites>();
  private revision = 0;

  constructor(private onChange: (snapshot: GroupCallPendingInvitesSnapshot) => void) {}

  public snapshot(groupCallId: GroupCallId): GroupCallPendingInvitesSnapshot {
    const call = this.calls.get('' + groupCallId);
    return {
      groupCallId,
      revision: this.revision,
      invites: call ? [...call.entries.values()].map((entry) => ({...entry, outgoingMessageIds: [...entry.outgoingMessageIds]})) : []
    };
  }

  public get(groupCallId: GroupCallId, peerId: PeerId): GroupCallPendingInviteEntry | undefined {
    return this.calls.get('' + groupCallId)?.entries.get(peerId);
  }

  /** A row for `peerId`, or the one there taking `calling` and the messages: tdesktop overwrites the state. */
  public register(groupCallId: GroupCallId, peerId: PeerId, calling: boolean, messageIds: number[] = []) {
    const key = '' + groupCallId;
    let call = this.calls.get(key);
    if(!call) {
      this.calls.set(key, call = {groupCallId, entries: new Map()});
    }

    const entry = call.entries.get(peerId);
    if(!entry) {
      call.entries.set(peerId, {peerId, calling, outgoingMessageIds: [...new Set(messageIds)]});
    } else {
      const outgoingMessageIds = [...new Set([...entry.outgoingMessageIds, ...messageIds])];
      if(entry.calling === calling && outgoingMessageIds.length === entry.outgoingMessageIds.length) {
        return;
      }

      entry.calling = calling;
      entry.outgoingMessageIds = outgoingMessageIds;
    }

    this.changed(call);
  }

  /** Calling becomes invited; an invited row stays as it is. */
  public stopCalling(groupCallId: GroupCallId, peerId: PeerId) {
    const call = this.calls.get('' + groupCallId);
    const entry = call?.entries.get(peerId);
    if(!entry?.calling) {
      return;
    }

    entry.calling = false;
    this.changed(call);
  }

  public remove(groupCallId: GroupCallId, peerId: PeerId) {
    const call = this.calls.get('' + groupCallId);
    if(!call?.entries.delete(peerId)) {
      return;
    }

    this.changed(call);
  }

  /** An outgoing invitation message to `peerId` was edited, whatever it says now. */
  public stopCallingByMessage(peerId: PeerId, messageId: number) {
    for(const call of this.calls.values()) {
      const entry = call.entries.get(peerId);
      if(entry?.outgoingMessageIds.includes(messageId)) {
        this.stopCalling(call.groupCallId, peerId);
      }
    }
  }

  /**
   * Messages deleted, by the server ids of private chats and basic groups - which are the account's, so a batch
   * names no chat: a row goes with any of its invitation messages.
   */
  public removeByMessages(messageIds: number[]) {
    if(!messageIds.length || !this.calls.size) {
      return;
    }

    const deleted = new Set(messageIds);
    for(const call of [...this.calls.values()]) {
      for(const entry of [...call.entries.values()]) {
        if(entry.outgoingMessageIds.some((id) => deleted.has(id))) {
          this.remove(call.groupCallId, entry.peerId);
        }
      }
    }
  }

  /** The call is over: its rows go, with no word about it (nothing shows a call that ended). */
  public dropCall(groupCallId: GroupCallId) {
    this.calls.delete('' + groupCallId);
  }

  private changed(call: CallInvites) {
    ++this.revision;
    if(!call.entries.size) {
      this.calls.delete('' + call.groupCallId);
    }

    this.onChange(this.snapshot(call.groupCallId));
  }
}

/**
 * A call's copy of the store's rows, in the tab: the latest snapshot of the call wins, and a row put in here
 * at once (the 1-on-1's other side at a hand-off) stands until the store has it, or has refused it.
 */
export class PendingInvitesMirror {
  /** The call the rows are of, and the store's revision they were taken at: a revision orders one call's snapshots only */
  private groupCallId: string;
  private revision = -1;
  private entries: GroupCallPendingInviteEntry[] = [];
  private local: GroupCallPendingInviteEntry[] = [];

  /**
   * Whether the rows changed. No snapshot leaves them as they are; one of another call than `groupCallId` is
   * not this call's. The first snapshot under a new id of the call (the canonical one a join by link adopts)
   * always applies, whatever the revision the rows of the old id were taken at.
   */
  public apply(snapshot: GroupCallPendingInvitesSnapshot | undefined, groupCallId: GroupCallId): boolean {
    if(!snapshot || groupCallId === undefined || '' + snapshot.groupCallId !== '' + groupCallId) {
      return false;
    }

    const id = '' + groupCallId;
    if(id === this.groupCallId && snapshot.revision <= this.revision) {
      return false;
    }

    const before = this.list();
    this.groupCallId = id;
    this.revision = snapshot.revision;
    this.entries = snapshot.invites;
    // * a local row the store has now is the store's
    this.local = this.local.filter((entry) => !this.entries.some((existing) => existing.peerId === entry.peerId));
    return !deepEqual(before, this.list());
  }

  /** The store has had its word on a local row: it is the store's from now on. Whether the rows changed. */
  public forgetLocal(peerId: PeerId) {
    const length = this.local.length;
    this.local = this.local.filter((entry) => entry.peerId !== peerId);
    return this.local.length !== length;
  }

  public addLocal(entry: GroupCallPendingInviteEntry) {
    if(this.has(entry.peerId)) {
      return false;
    }

    this.local.push(entry);
    return true;
  }

  public has(peerId: PeerId) {
    return this.list().some((entry) => entry.peerId === peerId);
  }

  public list(): GroupCallPendingInviteEntry[] {
    return this.local.length ? [...this.entries, ...this.local] : this.entries;
  }

  public clear() {
    this.groupCallId = undefined;
    this.revision = -1;
    this.entries = [];
    this.local = [];
  }
}
