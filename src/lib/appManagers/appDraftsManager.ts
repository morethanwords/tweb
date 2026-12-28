/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {MessageEntity, DraftMessage, MessagesSaveDraft, InputPeer, InputReplyTo, InputRichMessage, Update, Updates} from '@layer';
import type {MyMessage} from '@appManagers/appMessagesManager';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyPhoto} from '@appManagers/appPhotosManager';
import type {ReferenceContext} from '@lib/storages/references';
import tsNow from '@helpers/tsNow';
import assumeType from '@helpers/assumeType';
import {AppManager} from '@appManagers/manager';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import isOwnMessage from '@appManagers/utils/messages/isOwnMessage';
import isEphemeralMessageId from '@appManagers/utils/messageId/isEphemeralMessageId';
import draftsAreEqual from '@appManagers/utils/drafts/draftsAreEqual';
import isObject from '@helpers/object/isObject';
import pickKeys from '@helpers/object/pickKeys';
import setBooleanFlag from '@helpers/object/setBooleanFlag';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import createSerializedQueue, {SerializedQueue} from '@helpers/createSerializedQueue';
import ctx from '@environment/ctx';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import noop from '@helpers/noop';

export type MyDraftMessage = DraftMessage.draftMessage;

type SyncDraftArgs = {
  peerId: PeerId;
  threadId?: number;
  monoforumThreadId?: PeerId;
  localDraft?: DraftMessage;
  inputRichMessage?: InputRichMessage.inputRichMessage;
  saveOnServer?: boolean;
  force?: boolean;
  onlyOverEmpty?: boolean;
};

type ClearDraftArgs = {
  peerId: PeerId;
  threadId?: number;
  monoforumThreadId?: PeerId;
};

type DraftSyncState = {
  id: number;
  status: 'failed' | 'pending';
  queue: SerializedQueue;
  saved?: Promise<boolean>;
  /** ends the save's hold on the server's draft while its request has not gone yet: a newer save or a clear means it never will */
  release?: () => void;
};

/** The record the server's copy is measured against (tdesktop's skipCloudDraftUpdate). */
type DraftSaves = {
  pending: number;
  changed: number;
  acceptAfter: number;
};

// Allow two seconds for clock skew after saving a draft, as tdesktop does in `kSkipCloudDraftsFor`.
const CLOUD_DRAFT_SKIP_FOR = 2;
const DRAFT_SYNC_RECONCILE_DELAY = 2000;

export class AppDraftsManager extends AppManager {
  private drafts: {[peerIdAndThreadId: string]: MyDraftMessage};
  /** Drafts the server has not taken yet: kept on disk, or the older one it has would replace them after a reload */
  private unsavedDrafts: {[peerIdAndThreadId: string]: true} = {};
  private draftSyncId = 0;
  private draftSyncStates = new Map<string, DraftSyncState>();
  private draftSaves = new Map<string, DraftSaves>();
  private draftsClock = 0;
  private draftReads = new WeakMap<Update.updateDraftMessage, number>();
  private draftSyncReconcileKeys = new Map<string, ClearDraftArgs>();
  private draftSyncReconcileTimeout: number | undefined;
  private getAllDraftPromise: Promise<void> | undefined;
  private getAllDraftsResolved = false;

  protected after() {
    this.clear(true);

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateDraftMessage: (update) => {
        const {draft} = update;
        const {peerId, threadId, monoforumThreadId} = this.getUpdateDraftTarget(update);
        if(monoforumThreadId && draft._ === 'draftMessage') {
          if(draft.reply_to?._ === 'inputReplyToMessage' || draft.reply_to?._ === 'inputReplyToMonoForum') {
            draft.reply_to.monoforum_peer_id = monoforumThreadId;
          } else if(!draft.reply_to) {
            draft.reply_to = {
              _: 'inputReplyToMonoForum',
              monoforum_peer_id: this.appPeersManager.getInputPeerById(monoforumThreadId)
            };
          }
        }

        const key = this.getKey(peerId, monoforumThreadId || threadId);
        const askedAt = this.draftReads.get(update);
        // * the chat's AI style rides on its drafts but lives apart from them: a draft left out still brings it. Not a
        // * send's answer: it carries the style as it was when the message went, older than a change made since
        if(!update.local) {
          this.aiTonesManager.applyDraftChatStyle(peerId, draft, !threadId && !update.saved_peer_id, askedAt);
        }
        if(this.skipCloudDraft(key, draft, askedAt)) {
          // * another session may have written it in the same moment as this one saved, after the save
          this.scheduleDraftSyncReconcile(key, {peerId, threadId, monoforumThreadId});
          return;
        }

        // * a clear pushed with no date is of now: another session has just sent the draft or emptied it
        const isClearedNow = draft._ === 'draftMessageEmpty' && !draft.date && askedAt === undefined;
        if(!isClearedNow && this.keepsUnsavedDraft(key, draft)) {
          return;
        }

        this.saveDraft({
          peerId,
          threadId,
          monoforumThreadId,
          draft,
          notify: true,
          askedAt
        });
      }
    });

    this.appStateManager.storage.get('unsavedDrafts').then((unsavedDrafts) => {
      this.unsavedDrafts = unsavedDrafts || {};
    });

    this.appStateManager.storage.get('drafts').then((drafts) => {
      this.drafts = drafts || {};
      for(const key in this.drafts) {
        const [peerId, threadId] = key.split('_');
        this.saveRichMessageMedia(this.drafts[key], this.getReferenceContext(peerId.toPeerId(), +threadId));
      }
    });
  }

  public clear = (init?: boolean) => {
    this.draftSyncStates.clear();
    this.draftSaves.clear();
    this.draftSyncReconcileKeys.clear();
    if(this.draftSyncReconcileTimeout !== undefined) {
      clearTimeout(this.draftSyncReconcileTimeout);
      this.draftSyncReconcileTimeout = undefined;
    }

    if(!init) {
      this.getAllDraftPromise = undefined;
      this.getAllDraftsResolved = false;
    }

    // * after a difference too long everything is read from the server anew: a draft it has not taken is here only
    this.drafts = init ? {} : pickKeys(this.drafts, Object.keys(this.unsavedDrafts));
    if(init) this.unsavedDrafts = {};
  };

  private getKey(peerId: PeerId, threadId?: number) {
    return '' + peerId + (threadId ? '_' + threadId : '');
  }

  private getKeyTarget(key: string): ClearDraftArgs {
    const [strPeerId, strThreadId] = key.split('_');
    const peerId = strPeerId.toPeerId();
    // * a monoforum's draft is kept under the thread's peer, a forum's under the topic
    const isMonoforum = !!strThreadId && this.appPeersManager.isMonoforum(peerId);
    return {
      peerId,
      threadId: strThreadId && !isMonoforum ? +strThreadId : undefined,
      monoforumThreadId: isMonoforum ? strThreadId.toPeerId() : undefined
    };
  }

  /** My Notes, the thread with oneself in Saved Messages, has no draft of its own: it is Saved Messages', as on Android */
  private getDraftThreadId(peerId: PeerId, threadId?: number) {
    return threadId === peerId && peerId === this.rootScope.myId ? undefined : threadId;
  }

  private getUpdateDraftTarget(update: Update.updateDraftMessage) {
    const peerId = this.appPeersManager.getPeerId(update.peer);
    const monoforumThreadId = peerId !== this.rootScope.myId && update.saved_peer_id ?
      this.appPeersManager.getPeerId(update.saved_peer_id) :
      undefined;
    // * a channel's topic by its id here, as its saves, its dialog and its field have it
    const {top_msg_id} = update;
    const threadId = update.threadId || (top_msg_id && this.appMessagesIdsManager.generateMessageId(
      top_msg_id,
      this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined
    ));
    return {peerId, threadId, monoforumThreadId};
  }

  private getReferenceContext(peerId: PeerId, threadId?: number): ReferenceContext.referenceContextDraft {
    return {type: 'draft', peerId, threadId: threadId || undefined};
  }

  /** Read before asking the server for what holds drafts, handed back with what it brings (`skipCloudDraft`). */
  public getDraftsClock() {
    return this.draftsClock;
  }

  /** A change made here to what drafts carry besides themselves (a chat's AI style): a read asked for before it predates it */
  public tickDraftsClock() {
    return ++this.draftsClock;
  }

  private getDraftSaves(key: string) {
    let saves = this.draftSaves.get(key);
    if(!saves) this.draftSaves.set(key, saves = {pending: 0, changed: 0, acceptAfter: 0});
    return saves;
  }

  private startDraftSave(key: string) {
    const saves = this.getDraftSaves(key);
    ++saves.pending;
    return saves;
  }

  private endDraftSave(saves: DraftSaves) {
    --saves.pending;
    saves.changed = this.tickDraftsClock();
    saves.acceptAfter = Math.max(saves.acceptAfter, this.timeManager.getServerTime() + CLOUD_DRAFT_SKIP_FOR);
  }

  /** Whether a draft the server gives is older than this session's and is left out; `askedAt` is the drafts clock tick the read was asked at. */
  private skipCloudDraft(key: string, draft: DraftMessage | undefined, askedAt?: number) {
    const saves = this.draftSaves.get(key);
    if(!saves) return false;
    if(saves.pending) return true;
    if(askedAt !== undefined) return askedAt < saves.changed;
    return (draft?.date || 0) < saves.acceptAfter;
  }

  /** Whether what is typed here and not saved yet is newer than what the server gives */
  private keepsUnsavedDraft(key: string, draft: DraftMessage | undefined, topMessage?: MyMessage) {
    const local = this.drafts[key];
    // * dates are whole seconds: one of the same second may be this draft's own earlier save
    if(!local || !this.unsavedDrafts[key] || (draft?.date || 0) > local.date) return false;
    // * the page can be closed before the server says it has the draft, which is then sent from another device
    const isSent = !!local.message && topMessage?._ === 'message' &&
      isOwnMessage(topMessage, this.rootScope.myId) &&
      this.timeManager.toServerTime(topMessage.date) >= local.date &&
      topMessage.message === local.message.trim();
    return !isSent;
  }

  private setDraftUnsaved(key: string, unsaved: boolean) {
    if(!!this.unsavedDrafts[key] === unsaved) return;
    setBooleanFlag(this.unsavedDrafts, key, unsaved);
    this.appStateManager.storage.set({unsavedDrafts: this.unsavedDrafts});
  }

  private scheduleDraftSyncReconcile(key: string, target: ClearDraftArgs) {
    this.draftSyncReconcileKeys.set(key, target);
    this.draftSyncReconcileTimeout ??= ctx.setTimeout(
      this.reconcileDroppedDrafts,
      DRAFT_SYNC_RECONCILE_DELAY
    );
  }

  private reconcileDroppedDrafts = () => {
    this.draftSyncReconcileTimeout = undefined;
    if(!this.draftSyncReconcileKeys.size) return;

    // * a save still under way would leave out what the read brings of its draft: it is waited out
    if([...this.draftSyncReconcileKeys.keys()].some((key) => this.draftSaves.get(key)?.pending)) {
      this.draftSyncReconcileTimeout = ctx.setTimeout(
        this.reconcileDroppedDrafts,
        DRAFT_SYNC_RECONCILE_DELAY
      );
      return;
    }

    const targets = new Map(this.draftSyncReconcileKeys);
    this.draftSyncReconcileKeys.clear();
    this.requestAllDrafts(targets).catch(noop);
  };

  public getDraft(peerId: PeerId, threadId?: number) {
    return this.drafts[this.getKey(peerId, this.getDraftThreadId(peerId, threadId))];
  }

  public addMissedDialogsOrVoid() {
    if(this.getAllDraftsResolved) return;
    return this.addMissedDialogs();
  }

  public addMissedDialogs() {
    return this.getAllDrafts().then(() => {
      this.getAllDraftsResolved = true;

      for(const key in this.drafts) {
        if(key.indexOf('_') !== -1) { // exclude threads
          const peerId = key.split('_')[0]?.toPeerId() || 0;
          this.monoforumDialogsStorage.checkPreloadedDraft(peerId, this.drafts[key]);
          continue;
        }

        const peerId = key.toPeerId();
        const dialog = this.appMessagesManager.getDialogOnly(peerId);
        if(!dialog) {
          this.appMessagesManager.reloadConversation(peerId);
        }
      }

      this.sendUnsavedDrafts();
    });
  }

  /**
   * A draft the server had not taken before the page closed goes to it now, as tdesktop sends a local draft that differs
   * from the cloud's. Only after its drafts are read: a newer one, written elsewhere meanwhile, has replaced it by then
   */
  private sendUnsavedDrafts() {
    for(const key in this.unsavedDrafts) {
      const draft = this.drafts[key];
      // * a rich one is sent from what the field makes of it: without that it would go as an empty text
      if(!draft || draft.rich_message || this.draftSyncStates.has(key)) continue;
      Promise.resolve(this.syncDraft({...this.getKeyTarget(key), localDraft: draft})).catch(noop);
    }
  }

  private requestAllDrafts(asked?: Map<string, ClearDraftArgs>) {
    const askedAt = this.draftsClock;
    return this.apiManager.invokeApi('messages.getAllDrafts')
    .then((updates) => {
      const held = new Set<string>();
      // * what it brings is measured against the changes of each draft after it was asked for (`skipCloudDraft`)
      (updates as Updates.updates).updates?.forEach((update) => {
        if(update._ !== 'updateDraftMessage') return;
        this.draftReads.set(update, askedAt);
        const {peerId, threadId, monoforumThreadId} = this.getUpdateDraftTarget(update);
        held.add(this.getKey(peerId, monoforumThreadId || threadId));
      });
      const p = this.apiUpdatesManager.updatesState.syncLoading || Promise.resolve();
      return p.then(() => {
        this.apiUpdatesManager.processUpdateMessage(updates);

        // * it holds every draft there is: one asked for again that it leaves out was cleared (another session sent
        // * it, or emptied it), as a clear pushed then would say
        asked?.forEach((target, key) => {
          if(held.has(key) || !this.drafts[key]) return;
          const draft: DraftMessage.draftMessageEmpty = {_: 'draftMessageEmpty'};
          if(this.skipCloudDraft(key, draft, askedAt)) {
            this.scheduleDraftSyncReconcile(key, target);
            return;
          }

          // * a draft whose save failed is here only: the server not having it says nothing of it
          if(this.unsavedDrafts[key]) return;
          this.saveDraft({...target, draft, notify: true, askedAt});
        });
      });
    });
  }

  private getAllDrafts() {
    return this.getAllDraftPromise ??= forgetFailedRequest(this.requestAllDrafts(), () => this.getAllDraftPromise, () => this.getAllDraftPromise = undefined);
  }

  public saveDraft({
    peerId,
    threadId,
    monoforumThreadId,
    draft: apiDraft,
    notify,
    force,
    cloud,
    askedAt,
    topMessage,
    unsaved = false
  }: {
    peerId: PeerId,
    threadId?: number,
    monoforumThreadId?: PeerId,
    draft?: DraftMessage,
    notify?: boolean,
    force?: boolean,
    cloud?: boolean,
    askedAt?: number,
    topMessage?: MyMessage,
    unsaved?: boolean
  }) {
    const key = this.getKey(peerId, monoforumThreadId || threadId);
    if(cloud && this.skipCloudDraft(key, apiDraft, askedAt)) {
      // * one of another session's may have come with it
      if(apiDraft?._ === 'draftMessage' || this.drafts[key]) {
        this.scheduleDraftSyncReconcile(key, {peerId, threadId, monoforumThreadId});
      }

      return this.drafts[key];
    }

    // * one with no time it was asked at may be a dialog kept on disk, which holds this very draft: it says nothing of the server's
    if(cloud && (askedAt === undefined ?
      this.drafts[key] && this.unsavedDrafts[key] :
      this.keepsUnsavedDraft(key, apiDraft, topMessage)
    )) {
      return this.drafts[key];
    }

    const draft = this.processApiDraft(apiDraft, peerId, this.getReferenceContext(peerId, monoforumThreadId || threadId));
    // * a change here, a draft pushed or this session's own: a read asked for before it predates it (`skipCloudDraft`).
    // * Of two reads, neither is known to be the newer
    if(askedAt === undefined && (draft || this.drafts[key])) this.getDraftSaves(key).changed = this.tickDraftsClock();
    if(draft) {
      this.drafts[key] = draft;
    } else {
      delete this.drafts[key];
    }

    this.setDraftUnsaved(key, !!draft && unsaved);
    this.appStateManager.storage.set({
      drafts: this.drafts
    });

    if(notify) {
      this.rootScope.dispatchEvent('draft_updated', {
        peerId,
        threadId,
        monoforumThreadId,
        draft,
        force
      });
    }

    return draft;
  }

  private isEmptyDraft(draft: DraftMessage | undefined) {
    if(draft?._ !== 'draftMessage') {
      return true;
    }

    if(draft.reply_to !== undefined && (draft.reply_to as InputReplyTo.inputReplyToMessage).reply_to_msg_id > 0) {
      return false;
    }

    if(draft.rich_message?.blocks?.length) {
      return false;
    }

    if(!draft.message.length) {
      return true;
    }

    return false;
  }

  private processApiDraft(draft: DraftMessage | undefined, peerId: PeerId, context: ReferenceContext): MyDraftMessage | undefined {
    if(draft?._ !== 'draftMessage') {
      return undefined;
    }

    this.saveRichMessageMedia(draft, context);

    const replyTo = draft.reply_to as InputReplyTo.inputReplyToMessage;
    if(replyTo?.reply_to_msg_id) {
      // * the message is named by its id in the chat it is in (`reply_to_peer_id`), the thread by the draft's chat
      const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
      // * by what the peer says it is: the channel may not be known here yet
      const replyToPeer = replyTo.reply_to_peer_id as InputPeer;
      const replyToPeerId = replyToPeer && this.appPeersManager.getPeerId(replyToPeer);
      const replyToChannelId = replyToPeer ?
        (replyToPeer._ === 'inputPeerChannel' || replyToPeer._ === 'inputPeerChannelFromMessage' ? replyToPeerId.toChatId() : undefined) :
        channelId;
      replyTo.reply_to_msg_id = this.appMessagesIdsManager.generateMessageId(replyTo.reply_to_msg_id, replyToChannelId);
      replyTo.top_msg_id &&= this.appMessagesIdsManager.generateMessageId(replyTo.top_msg_id, channelId);
      replyTo.reply_to_peer_id &&= replyToPeerId;
      replyTo.monoforum_peer_id &&= this.appPeersManager.getPeerId(replyTo.monoforum_peer_id);
    }

    return draft;
  }

  private saveRichMessageMedia(draft: DraftMessage, context: ReferenceContext) {
    if(draft?._ === 'draftMessage' && draft.rich_message) {
      draft.rich_message.documents = (draft.rich_message.documents || [])
      .map((document) => this.appDocsManager.saveDoc(document, context))
      .filter((document): document is MyDocument => Boolean(document));
      draft.rich_message.photos = (draft.rich_message.photos || [])
      .map((photo) => this.appPhotosManager.savePhoto(photo, context))
      .filter((photo): photo is MyPhoto => Boolean(photo));
    }
  }

  /** The fetched drafts renew file references in place; applying them again would redraw a composer whose media is loading. */
  public refreshRichMessageMedia() {
    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getAllDrafts',
      processResult: (updates) => {
        if(updates._ !== 'updates' && updates._ !== 'updatesCombined') return;
        this.appPeersManager.saveApiPeers(updates);
        for(const update of updates.updates) {
          if(update._ !== 'updateDraftMessage') continue;
          const {peerId, threadId, monoforumThreadId} = this.getUpdateDraftTarget(update);
          this.saveRichMessageMedia(update.draft, this.getReferenceContext(peerId, monoforumThreadId || threadId));
        }
      }
    });
  }

  public syncDraft({peerId, threadId, monoforumThreadId, localDraft, inputRichMessage, saveOnServer = true, force = false, onlyOverEmpty}: SyncDraftArgs) {
    threadId = this.getDraftThreadId(peerId, threadId);
    const key = this.getKey(peerId, monoforumThreadId || threadId);
    const serverDraft = this.drafts[key];
    const isEqual = localDraft && serverDraft ? draftsAreEqual(serverDraft, localDraft) : serverDraft === localDraft;
    // * a reply alone is no text to lose: it stays with a chat whose text an attachment window took
    if(onlyOverEmpty && !isEqual && serverDraft && !this.isEmptyDraft({...serverDraft, reply_to: undefined})) {
      return false;
    }
    const syncState = this.draftSyncStates.get(key);
    if(
      isEqual &&
      (!saveOnServer || (syncState ? syncState.status !== 'failed' : !this.unsavedDrafts[key]))
    ) {
      // * the same draft on its way to the server: it is the server's once that save goes through
      return (saveOnServer && syncState?.saved) || true;
    }

    const params: MessagesSaveDraft = {
      peer: this.appPeersManager.getInputPeerById(peerId),
      message: ''
    };

    let draftObj: DraftMessage;
    if(this.isEmptyDraft(localDraft)) {
      draftObj = {_: 'draftMessageEmpty'};

      let monoforumPeerId = monoforumThreadId;
      if(
        !monoforumPeerId &&
        this.appPeersManager.isMonoforum(peerId) &&
        (serverDraft?.reply_to?._ === 'inputReplyToMessage' || serverDraft?.reply_to?._ === 'inputReplyToMonoForum') &&
        serverDraft.reply_to.monoforum_peer_id
      ) {
        monoforumPeerId = getPeerId(serverDraft.reply_to.monoforum_peer_id);
      }

      if(monoforumPeerId)
        params.reply_to = {
          _: 'inputReplyToMonoForum',
          monoforum_peer_id: this.appPeersManager.getInputPeerById(monoforumPeerId)
        };
    } else {
      assumeType<DraftMessage.draftMessage>(localDraft);
      draftObj = localDraft;
      const message = localDraft.message;
      const entities = localDraft.entities;

      const replyTo = localDraft.reply_to as InputReplyTo.inputReplyToMessage;
      const isEphemeralReply = replyTo && (
        !Number.isInteger(replyTo.reply_to_msg_id) ||
        isEphemeralMessageId(replyTo.reply_to_msg_id) ||
        this.appMessagesManager.isEphemeralMessage(
          this.appMessagesManager.getMessageByPeer(peerId, replyTo.reply_to_msg_id)
        )
      );
      if(replyTo && !isEphemeralReply) {
        const replyToParam: InputReplyTo.inputReplyToMessage = {
          _: 'inputReplyToMessage',
          reply_to_msg_id: getServerMessageId(replyTo.reply_to_msg_id)!,
          poll_option: replyTo.poll_option,
          // * the quote stays with the draft, as tdesktop's ReplyToForMTP and iOS' apiReplyQuoteFields send it
          quote_text: replyTo.quote_text,
          quote_entities: replyTo.quote_entities,
          quote_offset: replyTo.quote_offset,
          quote_rich: replyTo.quote_rich
        };

        if(replyTo.reply_to_peer_id && !isObject(replyTo.reply_to_peer_id)) {
          replyToParam.reply_to_peer_id = this.appPeersManager.getInputPeerById(replyTo.reply_to_peer_id);
        }

        if(replyTo.monoforum_peer_id && !isObject(replyTo.monoforum_peer_id)) {
          replyToParam.monoforum_peer_id = this.appPeersManager.getInputPeerById(replyTo.monoforum_peer_id);
        }

        params.reply_to = replyToParam;
      } else if(monoforumThreadId) {
        params.reply_to = {
          _: 'inputReplyToMonoForum',
          monoforum_peer_id: this.appPeersManager.getInputPeerById(monoforumThreadId)
        }
      }

      if(entities?.length) {
        params.entities = this.appMessagesManager.getInputEntities(entities);
      }

      if(localDraft.pFlags.no_webpage) {
        params.no_webpage = localDraft.pFlags.no_webpage;
      }

      if(localDraft.pFlags.invert_media) {
        params.invert_media = localDraft.pFlags.invert_media;
      }

      if(localDraft.media) {
        params.media = localDraft.media;
      }

      // * the message effect chosen goes with the draft too: left out, the server's copy came back without it
      if(localDraft.effect) {
        params.effect = localDraft.effect;
      }

      params.message = message;
    }

    if(threadId) {
      const inputReplyTo: InputReplyTo.inputReplyToMessage = params.reply_to ??= {_: 'inputReplyToMessage'} as any;
      if(!inputReplyTo.reply_to_msg_id) {
        inputReplyTo.reply_to_msg_id = getServerMessageId(threadId)!;
      } else {
        inputReplyTo.top_msg_id = getServerMessageId(threadId)!;
      }
    }

    draftObj.date = this.timeManager.getServerTime();

    this.saveDraft({
      peerId,
      threadId,
      monoforumThreadId,
      draft: draftObj,
      notify: true,
      force,
      unsaved: saveOnServer
    });

    if(saveOnServer) {
      const syncId = ++this.draftSyncId;
      const previousSync = this.draftSyncStates.get(key);
      const queue = previousSync?.queue || createSerializedQueue();
      const saves = this.startDraftSave(key);
      let holds = true;
      const endSave = () => {
        if(!holds) return;
        holds = false;
        this.endDraftSave(saves);
      };
      const pendingState: DraftSyncState = {id: syncId, status: 'pending', queue, release: endSave};
      previousSync?.release?.();
      this.draftSyncStates.set(key, pendingState);

      let promise: Promise<unknown>;
      try {
        const resolvedInputRichMessage = inputRichMessage ?
          this.appMessagesManager.resolveInputRichMessage(inputRichMessage) :
          undefined;
        if(resolvedInputRichMessage) {
          params.rich_message = resolvedInputRichMessage;
        }

        // Validation and reference refresh can finish after a newer draft. Check at
        // dispatch time, and serialize requests already sent for this draft key.
        const invoke = () => queue.enqueue(() => {
          if(this.draftSyncStates.get(key)?.id !== syncId) return;
          // * its request goes: the hold lasts while it does, whatever comes meanwhile - between its tries (a file
          // * reference refreshed) a newer save or a clear lets go of it again
          pendingState.release = undefined;
          const request = this.apiManager.invokeApi('messages.saveDraft', params);
          // * a try ended: a save a newer one took the place of meanwhile lets go at once, any other may be let go of again
          const tryEnded = () => {
            if(this.draftSyncStates.get(key)?.id !== syncId) endSave();
            else pendingState.release = endSave;
          };
          request.then(tryEnded, tryEnded);
          return request;
        });
        promise = resolvedInputRichMessage ?
          this.appMessagesManager.assertRichMessage(resolvedInputRichMessage, {draft: true}).then(() => {
            return this.appMessagesManager.invokeWithRichMessageReferenceRetry(
              resolvedInputRichMessage,
              invoke
            );
          }) :
          invoke();
      } catch(error) {
        promise = Promise.reject(error);
      }

      // * whether this draft is the server's now: a newer one of the draft may have gone instead
      const saved = promise.then((result) => {
        endSave();
        if(this.draftSyncStates.get(key)?.id === syncId) {
          this.draftSyncStates.delete(key);
          if(result === true) this.setDraftUnsaved(key, false);
        }

        return result === true;
      }, (error) => {
        endSave();
        if(this.draftSyncStates.get(key)?.id === syncId) {
          this.draftSyncStates.set(key, {id: syncId, status: 'failed', queue});
        }

        throw error;
      });
      pendingState.saved = saved;

      const dialog = this.dialogsStorage.getDialogOnly(peerId); // * create or delete dialog when draft changes
      if(!dialog || !getServerMessageId(dialog.top_message)) {
        return saved.then((isSaved) => {
          return this.appMessagesManager.reloadConversation(peerId).then(() => isSaved);
        });
      }

      return saved;
    }

    this.cancelDraftSync(key);
    return true;
  }

  /** Clearing after send keeps the queue until a dispatched write settles, so a waiting save cannot reach the server after `clear_draft`. */
  private cancelDraftSync(key: string) {
    const previousSync = this.draftSyncStates.get(key);
    if(previousSync) {
      previousSync.release?.();
      const id = ++this.draftSyncId;
      const {queue} = previousSync;
      this.draftSyncStates.set(key, {id, status: 'pending', queue});
      void queue.enqueue(() => {
        if(this.draftSyncStates.get(key)?.id !== id) return;
        this.draftSyncStates.delete(key);
      });
    }
  }

  public clearAllDrafts() {
    // * a draft saved while the request is on its way (another tab, a field still typed in) is newer than the clear
    const cleared = {...this.drafts};
    return this.apiManager.invokeApi('messages.clearAllDrafts').then((bool) => {
      if(!bool) {
        return;
      }

      // * the server tells this session nothing: what it keeps goes as well, as Android does after the answer
      for(const key in cleared) {
        if(this.drafts[key] !== cleared[key]) continue;
        this.dropDraft(this.getKeyTarget(key));
      }
    });
  }

  public clearDraft({peerId, threadId, monoforumThreadId}: ClearDraftArgs) {
    // * a subscriber's reply names his thread of the channel's direct messages, while his draft is the chat's own
    if(monoforumThreadId && !this.appPeersManager.canManageDirectMessages(peerId)) monoforumThreadId = undefined;
    if(threadId) {
      const emptyDraft: DraftMessage.draftMessageEmpty = {_: 'draftMessageEmpty'};
      this.syncDraft({peerId, threadId, monoforumThreadId, localDraft: emptyDraft as any, saveOnServer: false, force: true});
    } else {
      this.dropDraft({peerId, monoforumThreadId, force: true});
    }
  }

  private dropDraft({peerId, threadId, monoforumThreadId, force}: ClearDraftArgs & {force?: boolean}) {
    this.saveDraft({
      peerId,
      threadId,
      monoforumThreadId,
      draft: {_: 'draftMessageEmpty'},
      notify: true,
      force
    });
    this.cancelDraftSync(this.getKey(peerId, monoforumThreadId || threadId));
  }

  public setDraft(peerId: PeerId, threadId: number | undefined, message: string, entities?: MessageEntity[]) {
    const draft: DraftMessage.draftMessage = {
      _: 'draftMessage',
      date: tsNow(true),
      message,
      pFlags: {},
      entities
    };

    if(threadId) {
      this.syncDraft({peerId, threadId, localDraft: draft, saveOnServer: false, force: true});
    } else {
      this.saveDraft({
        peerId,
        threadId,
        draft,
        notify: true,
        force: true
      });
    }
  }
}
