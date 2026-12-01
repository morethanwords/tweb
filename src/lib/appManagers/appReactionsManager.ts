import {MessagesReactions, type AvailableReaction, type Message, type MessagePeerReaction, type MessagesAvailableReactions, type Reaction, type ReactionCount, type Update, type Updates, ChatReactions, Peer, Document, MessagesSavedReactionTags, SavedReactionTag, AvailableEffect, MessagesAvailableEffects, MessageReactions, PaidReactionPrivacy} from '@layer';
import findAndSplice from '@helpers/array/findAndSplice';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import assumeType from '@helpers/assumeType';
import callbackify from '@helpers/callbackify';
import callbackifyAll from '@helpers/callbackifyAll';
import noop from '@helpers/noop';
import copy from '@helpers/object/copy';
import deepEqual from '@helpers/object/deepEqual';
import pause from '@helpers/schedulers/pause';
import tsNow from '@helpers/tsNow';
import {ReferenceContext} from '@lib/storages/references';
import {AppManager} from '@appManagers/manager';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import isEphemeralMessageId from '@appManagers/utils/messageId/isEphemeralMessageId';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import availableReactionToReaction from '@appManagers/utils/reactions/availableReactionToReaction';
import filterReactionsAtUniqCap, {isMessageAtUniqReactionCap, resolveReactionsUniqMax} from '@appManagers/utils/reactions/filterReactionsAtUniqCap';
import {NULL_PEER_ID, SEND_PAID_REACTION_ANONYMOUS_PEER_ID} from '@appManagers/constants';
import insertInDescendSortedArray from '@helpers/array/insertInDescendSortedArray';
import {BroadcastEvents} from '@lib/rootScope';
import {md5} from 'js-md5';
import bytesFromHex from '@helpers/bytes/bytesFromHex';
import {bigIntFromBytes} from '@helpers/bigInt/bigIntConversion';
import bigInt from 'big-integer';
import forEachReverse from '@helpers/array/forEachReverse';
import fixEmoji from '@lib/richTextProcessor/fixEmoji';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import removeParticipantReactions from '@appManagers/utils/reactions/removeParticipantReactions';
import forgetFailedRequest from '@helpers/forgetFailedRequest';

const SAVE_DOC_KEYS = [
  'static_icon' as const,
  'appear_animation' as const,
  'select_animation' as const,
  'activate_animation' as const,
  'effect_animation' as const,
  'around_animation' as const,
  'center_icon' as const
];

const REFERENCE_CONTEXT: ReferenceContext = {
  type: 'reactions'
};

const AVAILABLE_EFFECTS_REFERENCE_CONTEXT: ReferenceContext = {
  type: 'availableEffects'
};

const REFRESH_TAGS_INTERVAL = 10 * 60e3;
const DELETE_PARTICIPANT_REACTIONS_REFRESH_LIMIT = 100;
// * the messages messages.getMessagesReactions answers for at once (tdlib's MAX_MESSAGE_IDS, a server limit)
const GET_MESSAGES_REACTIONS_LIMIT = 100;
// const REFRESH_TAGS_INTERVAL = 15e3;

export type PeerAvailableReactions = {
  type: ChatReactions['_'],
  reactions: Reaction[],
  trulyAll?: boolean,
  // the chat's own maximum of distinct reactions on a message (its full info's reactions_limit)
  reactionsLimit?: number,
  // reactions_uniq_max reached: the message already carries the max distinct reactions,
  // so `reactions` is narrowed to the present kinds and the custom-emoji search/packs
  // must be hidden (no new distinct reaction may be introduced).
  atUniqCap?: boolean
};

export type SendReactionOptions = {
  message: Message.message | Message.messageService | ReactionsContext,
  reaction?: Reaction | AvailableReaction,
  // onlyLocal?: boolean,
  onlyLocalWithUpdate?: boolean,
  onlyReturn?: boolean,
  sendAsPeerId?: PeerId,
  count?: number,
  // * a paid reaction's: the stars held back for it in the tab that sends it (stores/stars)
  reservationId?: string
};

export type ReactionsContext = Pick<Message.message, 'peerId' | 'mid' | 'reactions'>;

export class AppReactionsManager extends AppManager {
  private availableReactions: AvailableReaction[];
  private availableEffects: MaybePromise<AvailableEffect[]>;
  private sendReactionPromises: Map<string, Promise<any>>;
  // private lastSendingTimes: Map<string, number>;
  private reactions: {[key in 'recent' | 'top' | 'tags']?: Reaction[]};
  private savedReactionsTags: Map<PeerId, MaybePromise<SavedReactionTag[]>>;
  private paidReactionPrivacy?: PaidReactionPrivacy
  // * our paid reactions on their way, by what the post showed when each was put on it: what to show if it is refused
  private paidReactionsSending = new WeakMap<MessageReactions, {shownBefore: MessageReactions}>();

  protected after() {
    this.clear(true);

    this.rootScope.addEventListener('user_auth', () => {
      // * load a couple of generic animations early - they are the instant
      // * fallback when a reaction effect isn't loaded yet
      setTimeout(() => {
        this.preloadGenericAnimations().catch(noop);
      }, 2e3);

      setTimeout(() => {
        Promise.resolve(this.getAvailableReactions()).then(async(availableReactions) => {
          const toLoad: (Extract<keyof AvailableReaction, 'around_animation' | 'static_icon' | 'appear_animation' | 'center_icon'>)[] = [
            'around_animation',
            'static_icon',
            'appear_animation',
            'center_icon'
          ];

          for(let i = 0, length = Math.min(7, availableReactions.length); i < length; ++i) {
            const availableReaction = availableReactions[i];
            const promises = toLoad.map((key) => {
              // * downloadMediaURL (not downloadMedia) to mark the cache
              // * context, so fireAroundAnimation sees the effect as loaded
              return availableReaction[key] && this.apiFileManager.downloadMediaURL({media: availableReaction[key]}).catch(noop);
            });
            await Promise.all(promises);
            await pause(1000);
          }
        });

        this.getTopReactions();
      }, 7.5e3);

      this.getSavedReactionTags();
    });

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateSavedReactionTags: ({tags, savedPeerId}) => {
        if(!tags) {
          if(this.savedReactionsTags.get(savedPeerId)) {
            Promise.resolve(this.getSavedReactionTags(savedPeerId, true)).then((tags) => {
              this.apiUpdatesManager.processLocalUpdate({_: 'updateSavedReactionTags', tags, savedPeerId});
            });
          }

          return;
        }

        this.setSavedReactionTags(savedPeerId, tags);
      },
      updatePaidReactionPrivacy: this.onUpdatePaidReactionPrivacy,
      // * changed elsewhere — cleared on another device: the next picker asks again
      updateRecentReactions: () => {
        delete this.reactions.recent;
      }
    });

    this.rootScope.addEventListener('messages_reactions', (arr) => {
      for(const item of arr) {
        this.processMessageReactionsChanges(item);
      }
    });

    setInterval(() => {
      if(!this.savedReactionsTags.size) {
        return;
      }

      this.savedReactionsTags.clear();
      this.rootScope.dispatchEvent('saved_tags_clear');
    }, REFRESH_TAGS_INTERVAL);
  }

  public clear = (init = false) => {
    if(init) {
      this.sendReactionPromises = new Map();
      // this.lastSendingTimes = new Map();
      this.reactions = {};
    }

    this.savedReactionsTags = new Map();
  };

  public resetAvailableReactions() {
    this.availableReactions = undefined;
    return this.getAvailableReactions();
  }

  public getAvailableReactions() {
    if(this.availableReactions) return this.availableReactions;
    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getAvailableReactions',
      processResult: (messagesAvailableReactions) => {
        assumeType<MessagesAvailableReactions.messagesAvailableReactions>(messagesAvailableReactions);

        const availableReactions = this.availableReactions = messagesAvailableReactions.reactions;
        for(const reaction of availableReactions) {
          for(const key of SAVE_DOC_KEYS) {
            if(!reaction[key]) {
              continue;
            }

            reaction[key] = this.appDocsManager.saveDoc(reaction[key], REFERENCE_CONTEXT);
          }
        }

        MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
          name: 'availableReactions',
          value: availableReactions,
          accountNumber: this.getAccountNumber()
        });

        return availableReactions;
      },
      params: {
        hash: 0
      }
    });
  }

  public getActiveAvailableReactions() {
    return callbackify(this.getAvailableReactions(), (availableReactions) => {
      return availableReactions.filter((availableReaction) => !availableReaction.pFlags.inactive);
    });
  }

  public getAvailableReactionsForPeer(
    peerId: PeerId,
    unshiftQuickReaction?: boolean
  ): PeerAvailableReactions | Promise<PeerAvailableReactions> {
    const activeAvailableReactions = this.getActiveAvailableReactions();
    const topReactions = this.getTopReactions();
    const quickReaction = this.getQuickReaction();
    if(peerId.isUser()) {
      return callbackifyAll([
        topReactions,
        quickReaction
      ], ([topReactions, quickReaction]) => {
        const p: PeerAvailableReactions = {type: 'chatReactionsAll', reactions: topReactions};
        if(unshiftQuickReaction) {
          this.unshiftQuickReactionInner(p, quickReaction);
        }
        return p;
      });
    }

    const chatFull = this.appProfileManager.getChatFull(peerId.toChatId());
    return callbackifyAll([
      activeAvailableReactions,
      chatFull,
      quickReaction,
      topReactions
    ], ([
      activeAvailableReactions,
      chatFull,
      quickReaction,
      topReactions
    ]) => {
      let chatAvailableReactions: ChatReactions = chatFull._ === 'communityFull' ?
        {_: 'chatReactionsNone'} :
        chatFull.available_reactions ?? {_: 'chatReactionsNone'};

      let trulyAll: boolean;
      if(chatAvailableReactions._ === 'chatReactionsAll' && !chatAvailableReactions.pFlags.allow_custom) {
        chatAvailableReactions = {
          _: 'chatReactionsSome',
          reactions: activeAvailableReactions.map(availableReactionToReaction)
        };
        trulyAll = true;
      }

      let filteredChatReactions: Reaction[] = [];
      if(chatAvailableReactions._ === 'chatReactionsAll') {
        filteredChatReactions = topReactions;
      } else if(chatAvailableReactions._ === 'chatReactionsSome') {
        const filteredChatAvailableReactions = chatAvailableReactions.reactions.map((reaction) => {
          return activeAvailableReactions.find((availableReaction) => availableReaction.reaction === (reaction as Reaction.reactionEmoji).emoticon) || reaction;
        }).filter(Boolean);
        const indexes = new Map(activeAvailableReactions.map((availableReaction, idx) => [availableReaction.reaction, idx]));
        filteredChatAvailableReactions.sort((a, b) => (indexes.get((a as AvailableReaction.availableReaction).reaction) || 0) - (indexes.get((b as AvailableReaction.availableReaction).reaction) || 0));
        filteredChatReactions = filteredChatAvailableReactions.map((reaction) => {
          return reaction._ === 'availableReaction' ? availableReactionToReaction(reaction) : reaction;
        });
      }

      const p: PeerAvailableReactions = {
        type: chatAvailableReactions._,
        reactions: filteredChatReactions,
        trulyAll,
        reactionsLimit: chatFull._ === 'communityFull' ? undefined : chatFull.reactions_limit
      };

      if(chatAvailableReactions._ === 'chatReactionsAll' && unshiftQuickReaction) {
        this.unshiftQuickReactionInner(p, quickReaction);
      }

      if(chatFull._ === 'channelFull' && chatFull.pFlags.paid_reactions_available) {
        p.reactions.unshift({_: 'reactionPaid'});
      }

      return p;
    });
  }

  // Whether channel/group posts in this peer may carry a paid (star ⭐) reaction —
  // server-driven via channelFull.paid_reactions_available. Used to render an empty
  // paid-reaction button on posts that already have reactions but no paid one yet.
  public isPaidReactionAvailable(peerId: PeerId): MaybePromise<boolean> {
    if(peerId.isUser() || !this.appChatsManager.isChannel(peerId.toChatId())) {
      return false;
    }

    return callbackify(this.appProfileManager.getChannelFull(peerId.toChatId()), (channelFull) => {
      return !!channelFull?.pFlags?.paid_reactions_available;
    });
  }

  public getReactions(type: 'recent' | 'top' | 'tags') {
    if(this.reactions[type]) {
      return this.reactions[type];
    }

    let method: 'messages.getRecentReactions' | 'messages.getTopReactions' | 'messages.getDefaultTagReactions';
    if(type === 'recent') {
      method = 'messages.getRecentReactions';
    } else if(type === 'top') {
      method = 'messages.getTopReactions';
    } else {
      method = 'messages.getDefaultTagReactions';
    }

    return this.apiManager.invokeApiHashable({
      method,
      params: {
        limit: 75
      },
      processResult: (messagesReactions) => {
        assumeType<MessagesReactions.messagesReactions>(messagesReactions);
        return this.reactions[type] = messagesReactions.reactions;
      }
    });
  }

  public getTopReactions() {
    return this.getReactions('top');
  }

  public getRecentReactions() {
    return this.getReactions('recent');
  }

  /** Forgets the reactions used lately (`messages.clearRecentReactions`), as the reaction picker offers */
  public clearRecentReactions() {
    this.reactions.recent = [];
    return this.apiManager.invokeApi('messages.clearRecentReactions');
  }

  public getTagReactions(peerId?: PeerId) {
    return callbackifyAll([
      this.getReactions('tags'),
      this.getSavedReactionTags(peerId)
    ], ([reactions, tags]) => {
      reactions = reactions.slice();
      forEachReverse(tags, (tag) => {
        const reaction = findAndSplice(reactions, (reaction) => reactionsEqual(reaction, tag.reaction));
        if(reaction) {
          reactions.unshift(reaction);
        }
      });

      return reactions;
    });
  }

  private unshiftQuickReactionInner(peerAvailableReactions: PeerAvailableReactions, quickReaction: Reaction | AvailableReaction) {
    if(quickReaction._ === 'availableReaction') {
      quickReaction = availableReactionToReaction(quickReaction);
    }

    peerAvailableReactions.reactions = peerAvailableReactions.reactions.slice();
    findAndSplice(peerAvailableReactions.reactions, (reaction) => reactionsEqual(reaction, quickReaction));
    peerAvailableReactions.reactions.unshift(quickReaction);

    return peerAvailableReactions;
  }

  // private unshiftQuickReaction(
  //   availableReactions: AvailableReaction[] | PromiseLike<AvailableReaction.availableReaction[]>,
  //   quickReaction: ReturnType<AppReactionsManager['getQuickReaction']> = this.getQuickReaction()
  // ) {
  //   return callbackifyAll([
  //     availableReactions,
  //     quickReaction
  //   ], ([availableReactions, quickReaction]) => {
  //     return this.unshiftQuickReactionInner(availableReactions, quickReaction);
  //   });
  // }

  public getAvailableReactionsByMessage(
    message?: Message.message | Message.messageService,
    unshiftQuickReaction?: boolean
  ): ReturnType<AppReactionsManager['getAvailableReactionsForPeer']> {
    // if(!message) return {type: 'chatReactionsNone', reactions: []};
    let peerId: PeerId;
    if(!message) {
      peerId = NULL_PEER_ID;
    } else if(message._ === 'messageService') {
      peerId = message.peerId;
    } else {
      peerId = (
        message.fwd_from?.channel_post &&
        this.appPeersManager.isMegagroup(message.peerId) &&
        message.fromId === message.fwdFromId &&
        message.fromId
      ) || message.peerId;
    }

    if(peerId === this.appPeersManager.peerId) {
      const {reactions} = message;
      if(!reactions || reactions.pFlags.reactions_as_tags) {
        return callbackify(this.getTagReactions(), (reactions) => {
          const p: PeerAvailableReactions = {type: 'chatReactionsAll', reactions};
          return p;
        });
      }
    }

    return callbackifyAll([
      this.getAvailableReactionsForPeer(peerId, unshiftQuickReaction),
      this.apiManager.getAppConfig()
    ], ([peerAvailableReactions, appConfig]) => {
      const messageReactionsResults = message?.reactions?.results;
      if(
        messageReactionsResults &&
        peerAvailableReactions.type === 'chatReactionsSome' &&
        !peerAvailableReactions.trulyAll
      ) {
        peerAvailableReactions.reactions.sort((a, b) => {
          if(a._ === 'reactionPaid') return -Infinity;
          else if(a._ === 'reactionEmoji') return Infinity;
          const idx1 = messageReactionsResults.findIndex((reactionCount) => reactionsEqual(reactionCount.reaction, a));
          const idx2 = messageReactionsResults.findIndex((reactionCount) => reactionsEqual(reactionCount.reaction, b));
          return (idx1 === -1 ? Infinity : idx1) - (idx2 === -1 ? Infinity : idx2);
        });
      }

      // reactions_uniq_max — once a message already carries the max distinct reactions,
      // narrow the picker to the kinds already present (can't introduce a new distinct one)
      // and flag it so the UI hides the custom-emoji search/packs (tdesktop/iOS/Android parity).
      const uniqMax = resolveReactionsUniqMax(peerAvailableReactions.reactionsLimit, appConfig?.reactions_uniq_max);
      peerAvailableReactions.atUniqCap = isMessageAtUniqReactionCap(messageReactionsResults, uniqMax);
      peerAvailableReactions.reactions = filterReactionsAtUniqCap(
        peerAvailableReactions.reactions,
        messageReactionsResults,
        uniqMax
      );

      return peerAvailableReactions;
    });
  }

  // public isReactionActive(reaction: string) {
  //   if(!this.availableReactions) return false;
  //   return this.availableReactions.some((availableReaction) => availableReaction.reaction === reaction);
  // }

  public getQuickReaction() {
    return callbackifyAll([
      this.apiManager.getConfig(),
      this.getAvailableReactions()
    ], ([config, availableReactions]) => {
      const reaction = config.reactions_default;
      if(reaction?._ === 'reactionEmoji') {
        return availableReactions.find((availableReaction) => availableReaction.reaction === reaction.emoticon);
      }

      return reaction as Reaction.reactionCustomEmoji;
    });
  }

  public getReactionCached(reaction: string) {
    return this.availableReactions.find((availableReaction) => availableReaction.reaction === reaction);
  }

  public getReaction(reaction: string) {
    return callbackify(this.getAvailableReactions(), () => {
      return this.getReactionCached(reaction);
    });
  }

  public getMessagesReactions(peerId: PeerId, mids: number[]) {
    mids = mids.filter((mid) => (
      !this.appMessagesManager.isEphemeralMessageId(mid) &&
      !this.appMessagesManager.isEphemeralMessage(
        this.appMessagesManager.getMessageByPeer(peerId, mid)
      )
    ));
    if(!mids.length) {
      return Promise.resolve();
    }

    if(mids.length > GET_MESSAGES_REACTIONS_LIMIT) {
      const parts: Promise<unknown>[] = [];
      for(let i = 0; i < mids.length; i += GET_MESSAGES_REACTIONS_LIMIT) {
        parts.push(this.getMessagesReactions(peerId, mids.slice(i, i + GET_MESSAGES_REACTIONS_LIMIT)));
      }

      return Promise.all(parts).then(noop);
    }

    const getMessage = (mid: number) => this.appMessagesManager.getMessageByPeer(peerId, mid) as Message.message;
    // * the reactions each message had when they were asked for: one an update changed meanwhile is newer than the answer
    const askedReactions = new Map(mids.map((mid) => [mid, copy(getMessage(mid)?.reactions)]));

    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getMessagesReactions',
      params: {
        id: mids.map((mid) => getServerMessageId(mid)),
        peer: this.appPeersManager.getInputPeerById(peerId)
      },
      processResult: (updates) => {
        // * a message with no reactions left is not in the answer: it has none now, as tdlib and tdesktop take it - but
        // * for one with a reaction of ours, which may be on its way still: the answer was asked for before it
        const list = (updates as Updates.updates).updates;
        if(list) {
          const answered = new Set(list.map((update) => {
            return update._ === 'updateMessageReactions' && this.appPeersManager.getPeerId(update.peer) === peerId ?
              update.msg_id :
              undefined;
          }));

          for(const mid of mids) {
            const message = getMessage(mid);
            const reactions = message?.reactions;
            if(
              answered.has(getServerMessageId(mid)) ||
              !reactions?.results.length ||
              !deepEqual(reactions, askedReactions.get(mid)) ||
              reactions.results.some((reactionCount) => reactionCount.chosen_order !== undefined) ||
              reactions.top_reactors?.some((reactor) => reactor.pFlags.my)
            ) {
              continue;
            }

            // * as the server sends a message's last reaction taken off
            list.push(this.makeMessageReactionsUpdate(peerId, message, {_: 'messageReactions', pFlags: {}, results: []}));
          }
        }

        this.apiUpdatesManager.processUpdateMessage(updates);
      }
    });
  }

  public getMessageReactionsList(peerId: PeerId, mid: number, limit: number, reaction?: Reaction, offset?: string) {
    if(isEphemeralMessageId(mid)) {
      return Promise.reject({type: 'MESSAGE_ID_INVALID'} as ApiError);
    }

    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getMessageReactionsList',
      params: {
        peer: this.appPeersManager.getInputPeerById(peerId),
        id: getServerMessageId(mid),
        limit,
        reaction,
        offset
      },
      processResult: (messageReactionsList) => {
        this.appPeersManager.saveApiPeers(messageReactionsList);
        return messageReactionsList;
      }
    });
  }

  public canDeleteParticipantReactions(peerId: PeerId) {
    return peerId.isAnyChat() && this.appChatsManager.hasRights(peerId.toChatId(), 'delete_messages');
  }

  public reportParticipantReaction({
    peerId,
    mid,
    participantPeerId
  }: {
    peerId: PeerId,
    mid: number,
    participantPeerId: PeerId
  }) {
    if(isEphemeralMessageId(mid)) {
      return Promise.reject({type: 'MESSAGE_ID_INVALID'} as ApiError);
    }

    return this.apiManager.invokeApiSingle('messages.reportReaction', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: getServerMessageId(mid),
      reaction_peer: this.appPeersManager.getInputPeerById(participantPeerId)
    });
  }

  /** An update of a message's reactions, with the topic and the direct messages' chat the message is in */
  private makeMessageReactionsUpdate(
    peerId: PeerId,
    message: Message.message,
    reactions: MessageReactions
  ): Update.updateMessageReactions {
    const isForum = this.appPeersManager.isForum(peerId);
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    const threadId = (isForum || isBotforum) ? getMessageThreadId(message, {isForum, isBotforum}) : undefined;
    return {
      _: 'updateMessageReactions',
      peer: this.appPeersManager.getOutputPeer(peerId),
      msg_id: getServerMessageId(message.mid),
      top_msg_id: threadId ? getServerMessageId(threadId) : undefined,
      saved_peer_id: message.saved_peer_id,
      reactions
    };
  }

  private removeParticipantReactionsLocally({
    peerId,
    participantPeerId,
    mid,
    originMid,
    knownReaction
  }: {
    peerId: PeerId,
    participantPeerId: PeerId,
    mid?: number,
    originMid?: number,
    knownReaction?: Reaction
  }): number[] {
    const storage = this.appMessagesManager.getHistoryMessagesStorage(peerId);
    const messages = mid !== undefined ? [storage.get(mid)] : Array.from(storage.values());
    const reactionMids: number[] = [];

    for(const message of messages) {
      if(!message?.reactions) {
        continue;
      }

      if(getServerMessageId(message.mid) > 0) {
        reactionMids.push(message.mid);
      }

      const reactions = removeParticipantReactions({
        reactions: message.reactions,
        participantPeerId,
        knownReaction: message.mid === (mid ?? originMid) ? knownReaction : undefined
      });
      if(reactions === message.reactions) {
        continue;
      }

      this.apiUpdatesManager.processLocalUpdate({
        ...this.makeMessageReactionsUpdate(peerId, message as Message.message, reactions),
        local: true
      });
    }

    return reactionMids;
  }

  public deleteParticipantReaction({
    peerId,
    mid,
    participantPeerId,
    knownReaction
  }: {
    peerId: PeerId,
    mid: number,
    participantPeerId: PeerId,
    knownReaction?: Reaction
  }) {
    if(isEphemeralMessageId(mid)) {
      return Promise.reject({type: 'MESSAGE_ID_INVALID'} as ApiError);
    }

    this.removeParticipantReactionsLocally({peerId, participantPeerId, mid, knownReaction});

    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.deleteParticipantReaction',
      params: {
        peer: this.appPeersManager.getInputPeerById(peerId),
        msg_id: getServerMessageId(mid),
        participant: this.appPeersManager.getInputPeerById(participantPeerId)
      },
      processResult: (updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates);
        return updates;
      }
    });
  }

  public deleteParticipantReactions({
    peerId,
    participantPeerId,
    originMid,
    knownReaction
  }: {
    peerId: PeerId,
    participantPeerId: PeerId,
    originMid?: number,
    knownReaction?: Reaction
  }) {
    const reactionMids = this.removeParticipantReactionsLocally({
      peerId,
      participantPeerId,
      mid: undefined,
      originMid,
      knownReaction
    });

    return this.apiManager.invokeApiSingle('messages.deleteParticipantReactions', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      participant: this.appPeersManager.getInputPeerById(participantPeerId)
    }).then((result) => {
      // The bulk method returns Bool instead of reaction updates. Optimistic
      // cleanup can only identify participants present in the truncated local
      // lists, so refresh a bounded set of the newest loaded reaction counters.
      const mids = reactionMids
      .sort((a, b) => getServerMessageId(b) - getServerMessageId(a))
      .slice(0, DELETE_PARTICIPANT_REACTIONS_REFRESH_LIMIT);
      if(mids.length) {
        this.getMessagesReactions(peerId, mids).catch(noop);
      }

      return result;
    });
  }

  public setDefaultReaction(reaction: Reaction) {
    return this.apiManager.invokeApi('messages.setDefaultReaction', {reaction}).then(async(value) => {
      if(value) {
        const appConfig = await this.apiManager.getConfig();
        if(appConfig) {
          appConfig.reactions_default = reaction;
        }/*  else { // if no config or loading it - overwrite
          this.apiManager.getAppConfig(true);
        } */

        this.rootScope.dispatchEvent('quick_reaction', reaction);
      }

      return value;
    });
  }

  public async sendReaction({
    message,
    reaction,
    // onlyLocal,
    onlyLocalWithUpdate,
    onlyReturn,
    sendAsPeerId,
    count,
    reservationId
  }: SendReactionOptions): Promise<MessageReactions> {
    if(this.appMessagesManager.isEphemeralMessage(message)) {
      return message.reactions;
    }

    if(reaction._ === 'availableReaction') {
      reaction = {
        _: 'reactionEmoji',
        emoticon: reaction.reaction
      };
    }

    const isPaidReaction = reaction._ === 'reactionPaid';
    const [limit, paidReactionPrivacy] = await Promise.all([
      this.apiManager.getLimit('reactions'),
      isPaidReaction && this.getPaidReactionPrivacy()
    ]);

    message = this.appMessagesManager.getMessageByPeer(message.peerId, message.mid) as Message.message;

    // const lastSendingTimeKey = message.peerId + '_' + message.mid;
    // const lastSendingTime = this.lastSendingTimes.get(lastSendingTimeKey);
    // if(lastSendingTime) {
    //   return;
    // } else {
    //   this.lastSendingTimes.set(lastSendingTimeKey, Date.now());
    //   setTimeout(() => {
    //     this.lastSendingTimes.delete(lastSendingTimeKey);
    //   }, 333);
    // }

    const {peerId, mid} = message;
    let myPeer: Peer;
    if(sendAsPeerId) {
      myPeer = this.appPeersManager.getOutputPeer(sendAsPeerId);
    } else {
      myPeer = this.appMessagesManager.generateFromId(peerId) ?? this.appPeersManager.getOutputPeer(peerId);
    }
    const myPeerId = this.appPeersManager.getPeerId(myPeer);

    const unsetReactionCount = (reactionCount: ReactionCount) => {
      --reactionCount.count;
      delete reactionCount.chosen_order;

      if(reactionsEqual(reaction as Reaction, reactionCount.reaction)) {
        reaction = undefined as Reaction;
      }

      if(!reactionCount.count) {
        indexOfAndSplice(reactions.results, reactionCount);
      }/*  else {
        insertInDescendSortedArray(reactions.results, chosenReaction, 'count', chosenReactionIdx);
      } */

      if(reactions.recent_reactions) {
        findAndSplice(
          reactions.recent_reactions,
          (recentReaction) => reactionsEqual(recentReaction.reaction, reactionCount.reaction) &&
            this.appPeersManager.getPeerId(recentReaction.peer_id) === myPeerId
        );
      }

      if(!reactions.results.length) {
        reactions = undefined;
      }
    };

    const canSeeList = message.reactions?.pFlags?.can_see_list ||
      !this.appPeersManager.isBroadcast(message.peerId) ||
      message.peerId.isUser();
    if(!message.reactions) {
      message.reactions = {
        _: 'messageReactions',
        results: [],
        recent_reactions: canSeeList ? [] : undefined,
        pFlags: {
          can_see_list: canSeeList || undefined
        }
      };
    }

    // * what the message shows before this reaction is put on it locally
    const shownBefore = message.reactions;
    let reactions = /* onlyLocal ? message.reactions :  */copy(message.reactions);
    const chosenReactions = reactions.results.filter((reactionCount) => reactionCount.chosen_order !== undefined && reactionCount.chosen_order >= 0);
    chosenReactions.sort((a, b) => b.chosen_order - a.chosen_order);
    const unsetReactions: ReactionCount[] = [];
    const chosenReactionIdx = chosenReactions.findIndex((reactionCount) => reactionsEqual(reactionCount.reaction, reaction as Reaction));
    if(chosenReactionIdx !== -1) unsetReactions.push(...chosenReactions.splice(chosenReactionIdx, 1));
    // * stars sent are not one of the chosen reactions the limit counts: they push none of them out (tdesktop)
    if(!isPaidReaction) unsetReactions.push(...chosenReactions.splice(limit - +(chosenReactionIdx === -1)));
    unsetReactions.forEach((reactionCount) => {
      chosenReactions.forEach((chosenReactionCount) => {
        if(chosenReactionCount.chosen_order > reactionCount.chosen_order) {
          --chosenReactionCount.chosen_order;
        }
      });

      unsetReactionCount(reactionCount);
    });

    const chosenReactionsLength = chosenReactions.length;
    chosenReactions.forEach((reactionCount, idx) => {
      reactionCount.chosen_order = chosenReactionsLength - 1 - idx;
    });

    if(reaction) {
      if(!reactions) {
        reactions/*  = message.reactions */ = {
          _: 'messageReactions',
          results: [],
          pFlags: {}
        };

        if(canSeeList) {
          reactions.pFlags.can_see_list = true;
        }
      }

      if(!reactions.results.length && peerId === this.appPeersManager.peerId) {
        reactions.pFlags.reactions_as_tags = true;
      }

      let reactionCountIdx = reactions.results.findIndex((reactionCount) => reactionsEqual(reactionCount.reaction, reaction as Reaction));
      let reactionCount = reactionCountIdx !== -1 && reactions.results[reactionCountIdx];
      if(!reactionCount) {
        reactionCount = {
          _: 'reactionCount',
          count: 0,
          reaction
        };

        if(isPaidReaction) {
          reactions.results.unshift(reactionCount);
          reactionCountIdx = 0;
        } else {
          reactionCountIdx = reactions.results.push(reactionCount) - 1;
        }
      }

      if(isPaidReaction) {
        reactionCount.count += count;
        reactionCount.chosen_order = -1;

        reactions.top_reactors ??= [];
        let topReactor = findAndSplice(reactions.top_reactors, (topReactor) => topReactor.pFlags.my);
        if(!topReactor) {
          topReactor = {
            _: 'messageReactor',
            count: 0,
            pFlags: {
              my: true
            }
          };
        }

        let myPeerId = sendAsPeerId;
        if(!myPeerId) {
          if(topReactor.pFlags.anonymous) {
            myPeerId = SEND_PAID_REACTION_ANONYMOUS_PEER_ID;
          } else if(topReactor.peer_id) {
            myPeerId = this.appPeersManager.getPeerId(topReactor.peer_id);
          } else if(paidReactionPrivacy._ === 'paidReactionPrivacyPeer') {
            myPeerId = this.appPeersManager.getPeerId(paidReactionPrivacy.peer);
          } else if(paidReactionPrivacy._ === 'paidReactionPrivacyDefault') {
            myPeerId = this.appPeersManager.peerId;
          } else {
            myPeerId = SEND_PAID_REACTION_ANONYMOUS_PEER_ID;
          }
        }

        delete topReactor.pFlags.anonymous;
        if(sendAsPeerId === SEND_PAID_REACTION_ANONYMOUS_PEER_ID) {
          topReactor.pFlags.anonymous = true;
          myPeerId = this.appPeersManager.peerId;
        }

        topReactor.peer_id = this.appPeersManager.getOutputPeer(myPeerId);

        topReactor.count += count;
        insertInDescendSortedArray(reactions.top_reactors, topReactor, 'count');
        topReactor.pFlags.top = reactions.top_reactors.indexOf(topReactor) < 3 || undefined;
      } else {
        ++reactionCount.count;
        reactionCount.chosen_order = chosenReactions.length ? chosenReactions[0].chosen_order + 1 : 0;
        chosenReactions.unshift(reactionCount);
      }

      if(!reactions.recent_reactions && canSeeList) {
        reactions.recent_reactions = [];
      }

      if(reactions.recent_reactions) {
        const peerReaction: MessagePeerReaction = {
          _: 'messagePeerReaction',
          reaction,
          peer_id: myPeer,
          pFlags: {},
          date: tsNow(true)
        };

        if(!this.appPeersManager.isMegagroup(peerId) && false) {
          reactions.recent_reactions.push(peerReaction);
          reactions.recent_reactions = reactions.recent_reactions.slice(-3);
        } else {
          reactions.recent_reactions.unshift(peerReaction);
          reactions.recent_reactions = reactions.recent_reactions.slice(0, 3);
        }
      }

      // insertInDescendSortedArray(reactions.results, reactionCount, 'count', reactionCountIdx);
    }

    const availableReactions = this.availableReactions;
    if(reactions && availableReactions?.length) {
      const indexes: Map<DocId | string, number> = new Map();
      availableReactions.forEach((availableReaction, idx) => {
        indexes.set(availableReaction.reaction, idx);
      });

      reactions.results.sort((a, b) => {
        const id1 = (a.reaction as Reaction.reactionCustomEmoji).document_id || (a.reaction as Reaction.reactionEmoji).emoticon;
        const id2 = (b.reaction as Reaction.reactionCustomEmoji).document_id || (b.reaction as Reaction.reactionEmoji).emoticon;
        return (b.count - a.count) || ((indexes.get(id1) ?? 0) - (indexes.get(id2) ?? 0));
      });

      const paidReactionIndex = reactions.results.findIndex((reactionCount) => reactionCount.reaction._ === 'reactionPaid');
      if(paidReactionIndex !== -1) {
        reactions.results.unshift(reactions.results.splice(paidReactionIndex, 1)[0]);
      }
    }

    if(onlyReturn) {
      return reactions;
    }

    // if(onlyLocal) {
    //   message.reactions = reactions;
    //   this.rootScope.dispatchEvent('messages_reactions', [{
    //     message: message as Message.message,
    //     changedResults: [],
    //     removedResults: []
    //   }]);
    //   return;
    // }

    // * the post's reactions as they are shown until the server's come: these, or the ones from before them
    const showLocalReactions = (reactions: MessageReactions) => this.apiUpdatesManager.processLocalUpdate({
      _: 'updateMessageReactions',
      peer: (message as Message.message).peer_id,
      msg_id: (message as Message.message).id,
      reactions,
      local: true
    });

    showLocalReactions(reactions);

    if(onlyLocalWithUpdate) {
      return;
    }

    const onUpdates = (updates: Updates) => {
      assumeType<Updates.updates>(updates);

      const editMessageUpdateIdx = updates.updates.findIndex((update) => update._ === 'updateEditMessage' || update._ === 'updateEditChannelMessage');
      if(editMessageUpdateIdx !== -1) {
        const editMessageUpdate = updates.updates[editMessageUpdateIdx] as Update.updateEditMessage | Update.updateEditChannelMessage;
        updates.updates[editMessageUpdateIdx] = {
          _: 'updateMessageReactions',
          msg_id: msgId,
          peer: this.appPeersManager.getOutputPeer(peerId),
          reactions: (editMessageUpdate.message as Message.message).reactions,
          pts: editMessageUpdate.pts,
          pts_count: editMessageUpdate.pts_count
        };
      }

      this.apiUpdatesManager.processUpdateMessage(updates);
      if(isPaidReaction) this.apiUpdatesManager.processPaidMessageUpdate({
        paidStars: count,
        reservationId
      });
    };

    const msgId = getServerMessageId(mid);
    if(isPaidReaction) {
      const currentTime = tsNow(true);

      const randomPart = Math.floor(Math.random() * Math.pow(2, 32));
      const uniqueId = bigInt(currentTime).shiftLeft(32).or(randomPart);
      const randomId = uniqueId.toString();

      const sending = {shownBefore};
      this.paidReactionsSending.set(shownBefore, sending);
      const settle = () => {
        if(this.paidReactionsSending.get(sending.shownBefore) === sending) {
          this.paidReactionsSending.delete(sending.shownBefore);
        }
      };

      this.apiManager.invokeApi('messages.sendPaidReaction', {
        count,
        msg_id: msgId,
        peer: this.appPeersManager.getInputPeerById(peerId),
        random_id: randomId,
        private: this.peerIdToPaidReactionPrivacy(sendAsPeerId)
      }).then((updates) => {
        settle();
        onUpdates(updates);
      }, () => {
        settle();
        // * nothing was paid (tdesktop: `credits->unlock`): the stars held back are the user's again, and the post
        // * shows the stars it really has instead of the ones put on it locally - as it was before them while nothing
        // * else came (the server leaves a post with no reactions out of its answer), and as the server has it. More
        // * stars of ours put on these while they were on their way go back to before both if they are refused too
        this.apiUpdatesManager.releaseReservedStars(reservationId, count);
        const next = this.paidReactionsSending.get(reactions);
        if(next) {
          this.paidReactionsSending.delete(reactions);
          next.shownBefore = sending.shownBefore;
          this.paidReactionsSending.set(next.shownBefore, next);
        } else if((this.appMessagesManager.getMessageByPeer(peerId, mid) as Message.message)?.reactions === reactions) {
          showLocalReactions(sending.shownBefore);
        }

        this.getMessagesReactions(peerId, [mid]).catch(noop);
      });
      return;
    }

    const promiseKey = [peerId, mid].join('-');
    const promise = this.apiManager.invokeApi('messages.sendReaction', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: msgId,
      reaction: chosenReactions.map((reactionCount) => reactionCount.reaction).reverse()
    }).then(onUpdates).catch((err: ApiError) => {
      if(err.type === 'REACTION_INVALID' && this.sendReactionPromises.get(promiseKey) === promise) {
        this.sendReaction({
          message,
          reaction: chosenReactions[0]?.reaction,
          onlyLocalWithUpdate: true,
          sendAsPeerId
        });
      }
    }).finally(() => {
      if(this.sendReactionPromises.get(promiseKey) === promise) {
        this.sendReactionPromises.delete(promiseKey);
      }
    });

    this.sendReactionPromises.set(promiseKey, promise);
  }

  private preloadGenericAnimations(count = 2) {
    return Promise.resolve(this.appStickersManager.getLocalStickerSet('inputStickerSetEmojiGenericAnimations')).then((messagesStickerSet) => {
      const documents = (messagesStickerSet.documents as Document.document[]).slice();
      const promises: Promise<any>[] = [];
      for(let i = 0; i < count && documents.length; ++i) {
        const [document] = documents.splice(Math.floor(Math.random() * documents.length), 1);
        promises.push(this.apiFileManager.downloadMediaURL({media: document}).catch(noop));
      }

      return Promise.all(promises);
    });
  }

  public getRandomGenericAnimation() {
    return callbackify(this.appStickersManager.getLocalStickerSet('inputStickerSetEmojiGenericAnimations'), (messagesStickerSet) => {
      const documents = messagesStickerSet.documents as Document.document[];
      if(!documents.length) {
        return;
      }

      const pickRandom = (documents: Document.document[]) => documents[Math.floor(Math.random() * documents.length)];
      const isDownloaded = (document: Document.document) => {
        const cacheContext = this.thumbsStorage.getCacheContext(document);
        return !!(cacheContext.downloaded || cacheContext.url);
      };

      const downloaded = documents.filter(isDownloaded);
      const notDownloaded = documents.filter((document) => !isDownloaded(document));

      // * prefer an animation that can be played instantly, while warming up
      // * another random one to keep the variety
      const warmingUp = notDownloaded.length ? pickRandom(notDownloaded) : undefined;
      if(warmingUp) {
        this.apiFileManager.downloadMediaURL({media: warmingUp}).catch(noop);
      }

      return downloaded.length ? pickRandom(downloaded) : warmingUp;
    });
  }

  private setSavedReactionTags(savedPeerId: PeerId, tags: SavedReactionTag[]) {
    this.savedReactionsTags.set(savedPeerId, tags);
    this.rootScope.dispatchEvent('saved_tags', {savedPeerId, tags});
  }

  public getSavedReactionTags(savedPeerId?: PeerId, overwrite?: boolean): MaybePromise<SavedReactionTag[]> {
    const {savedReactionsTags} = this;
    const cache = savedReactionsTags.get(savedPeerId);
    if(cache && !overwrite) {
      return cache;
    }

    const promise = this.apiManager.invokeApi('messages.getSavedReactionTags', {
      peer: savedPeerId ? this.appPeersManager.getInputPeerById(savedPeerId) : undefined,
      hash: 0
    }).then((messagesSavedReactionTags) => {
      const tags = (messagesSavedReactionTags as MessagesSavedReactionTags.messagesSavedReactionTags).tags || [];
      if(savedReactionsTags.get(savedPeerId) === promise) {
        // for(const tag of tags) {
        //   const {historyStorage} = this.appMessagesManager.processRequestHistoryOptions({
        //     peerId: peerId || this.appPeersManager.peerId,
        //     savedReaction: [tag.reaction as Reaction.reactionCustomEmoji]
        //   });

        //   historyStorage.count = tag.count;
        // }

        this.setSavedReactionTags(savedPeerId, tags);
      }

      return this.getSavedReactionTags(savedPeerId);
    });

    savedReactionsTags.set(savedPeerId, promise);
    return promise;
  }

  public async updateSavedReactionTag(reaction: Reaction, title?: string) {
    await this.apiManager.invokeApi('messages.updateSavedReactionTag', {reaction, title});
    const tags = await this.getSavedReactionTags();
    const tag = tags.find((tag) => reactionsEqual(tag.reaction, reaction));
    if(title) tag.title = title;
    else delete tag.title;
    this.apiUpdatesManager.processLocalUpdate({_: 'updateSavedReactionTags', tags});
  }

  public getAvailableEffects(overwrite?: boolean) {
    if(this.availableEffects && overwrite) {
      this.availableEffects = undefined;
    }

    return this.availableEffects ??= forgetFailedRequest(this.apiManager.invokeApiSingleProcess({
      method: 'messages.getAvailableEffects',
      processResult: (availableEffects) => {
        assumeType<MessagesAvailableEffects.messagesAvailableEffects>(availableEffects);
        availableEffects.documents.forEach((doc, idx, arr) => {
          arr[idx] = this.appDocsManager.saveDoc(doc, AVAILABLE_EFFECTS_REFERENCE_CONTEXT);
        });

        availableEffects.effects.forEach((availableEffect) => {
          availableEffect.emoticon = fixEmoji(availableEffect.emoticon);
        });

        return this.availableEffects = availableEffects.effects;
      }
    }), () => this.availableEffects, () => this.availableEffects = undefined);
  }

  public getAvailableEffect(effect: DocId) {
    return callbackify(this.getAvailableEffects(), (effects) => {
      return effects.find((availableEffect) => availableEffect.id === effect);
    });
  }

  public async searchAvailableEffects({q, emoticon}: {q?: string, emoticon?: string[]}) {
    const [emojis, availableEffects] = await Promise.all([
      q?.trim() ? (await this.appEmojiManager.prepareAndSearchEmojis({q, limit: Infinity})).map((emoji) => emoji.emoji) : emoticon,
      this.getAvailableEffects()
    ]);

    const set = new Set(emojis);
    return availableEffects.filter((availableEffect) => set.has(availableEffect.emoticon));
  }

  public processMessageReactionsChanges({message, changedResults, removedResults, savedPeerId}: BroadcastEvents['messages_reactions'][0] & {savedPeerId?: PeerId}) {
    if(message.peerId !== this.appPeersManager.peerId) {
      return;
    }

    const {reactions} = message;
    if(reactions && !reactions.pFlags.reactions_as_tags) {
      return;
    }

    if(savedPeerId === undefined) {
      this.processMessageReactionsChanges({
        message,
        changedResults,
        removedResults,
        savedPeerId: this.appPeersManager.getPeerId(message.saved_peer_id)
      });
    }

    const tags = this.savedReactionsTags.get(savedPeerId);
    if(!tags) {
      return;
    }

    if(tags instanceof Promise) {
      this.apiUpdatesManager.processLocalUpdate({_: 'updateSavedReactionTags', savedPeerId});
      return;
    }

    assumeType<SavedReactionTag[]>(tags);

    const getTagLongId = (tag: SavedReactionTag) => {
      const docId = (tag.reaction as Reaction.reactionCustomEmoji).document_id;
      if(docId) {
        return bigInt('' + docId, 10);
      }

      return bigIntFromBytes(bytesFromHex(md5((tag.reaction as Reaction.reactionEmoji).emoticon).slice(0, 16)));
    };

    const insert = (tag: SavedReactionTag) => {
      const cmp = (tag1: SavedReactionTag, tag2: SavedReactionTag) => {
        const diff = tag1.count - tag2.count;
        if(diff) {
          return diff;
        }

        const tag1LongId = getTagLongId(tag1);
        const tag2LongId = getTagLongId(tag2);
        return tag1LongId.compare(tag2LongId);
      };

      insertInDescendSortedArray(
        tags,
        tag,
        ((tag: any) => tag) as any,
        undefined,
        cmp as any
      );
    };

    for(const reactionCount of removedResults) {
      const index = tags.findIndex((tag) => reactionsEqual(tag.reaction, reactionCount.reaction));
      const tag = tags[index];
      if(!tag) {
        continue;
      }

      if(!--tag.count) {
        tags.splice(index, 1);
      } else {
        insert(tag);
      }
    }

    for(const reactionCount of changedResults) {
      let tag = tags.find((tag) => reactionsEqual(tag.reaction, reactionCount.reaction));
      if(!tag) {
        tag = {
          _: 'savedReactionTag',
          count: 0,
          reaction: reactionCount.reaction
        };
      }

      ++tag.count;
      insert(tag);
    }

    this.apiUpdatesManager.processLocalUpdate({
      _: 'updateSavedReactionTags',
      tags,
      savedPeerId
    });
  }

  public async getPaidReactionPrivacy() {
    if(!this.paidReactionPrivacy) {
      const response = await this.apiManager.invokeApiSingleProcess({
        method: 'messages.getPaidReactionPrivacy',
        params: {}
      });

      if(!this.paidReactionPrivacy) { // (good) if not set in another request or update
        const update = (response as Updates.updates).updates[0] as Update.updatePaidReactionPrivacy;
        this.onUpdatePaidReactionPrivacy(update);
      }
    }

    return this.paidReactionPrivacy;
  }

  private peerIdToPaidReactionPrivacy(peerId: PeerId) {
    let privacy: PaidReactionPrivacy;
    if(peerId === SEND_PAID_REACTION_ANONYMOUS_PEER_ID) {
      privacy = {_: 'paidReactionPrivacyAnonymous'};
    } else if(peerId === this.appPeersManager.peerId) {
      privacy = {_: 'paidReactionPrivacyDefault'};
    } else if(peerId) {
      privacy = {_: 'paidReactionPrivacyPeer', peer: this.appPeersManager.getInputPeerById(peerId)};
    }

    return privacy;
  }

  public togglePaidReactionPrivacy(peerId: PeerId, mid: number, sendAsPeerId: PeerId) {
    if(isEphemeralMessageId(mid)) {
      return Promise.reject({type: 'MESSAGE_ID_INVALID'} as ApiError);
    }

    return this.apiManager.invokeApi('messages.togglePaidReactionPrivacy', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: getServerMessageId(mid),
      private: this.peerIdToPaidReactionPrivacy(sendAsPeerId)
    }).then(() => {
      this.sendReaction({
        message: this.appMessagesManager.getMessageByPeer(peerId, mid),
        count: 0,
        onlyLocalWithUpdate: true,
        reaction: {_: 'reactionPaid'},
        sendAsPeerId
      });
    });
  }

  private onUpdatePaidReactionPrivacy = (update: Update.updatePaidReactionPrivacy) => {
    this.paidReactionPrivacy = update.private;
  };
}
