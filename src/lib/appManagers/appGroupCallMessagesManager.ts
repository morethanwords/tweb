import type {GroupCallId} from '@appManagers/appGroupCallsManager';
import type {GroupCallMessage, InputGroupCall, MessageEntity, TextWithEntities, Update} from '@layer';
import {AppManager} from '@appManagers/manager';
import {DEFAULT_LENGTH_LIMIT, deserializeGroupCallMessage, isGroupCallMessageEntity} from '@lib/calls/e2e/groupCallMessage';
import {getUpdatesList} from '@lib/calls/helpers/groupCallUpdates';
import Schema from '@lib/mtproto/schema';
import {randomLong} from '@helpers/random';

// tdesktop's, for an app config that has none
const DEFAULT_TTL = 10;
// TDLib's
const MAX_MESSAGES = 100;

export type GroupCallChatMessage = {
  /** stays the same when the server gives the message its id */
  key: number,
  id?: number,
  fromId: PeerId,
  date: number,
  text: TextWithEntities,
  /** went between the members encrypted: a conference shows no other */
  encrypted?: boolean,
  randomId?: string,
  pending?: boolean,
  failed?: boolean
};

/** The messages of the calls, each kept for `group_call_message_ttl` as in the other clients */
export default class AppGroupCallMessagesManager extends AppManager {
  private messages: Map<GroupCallId, GroupCallChatMessage[]> = new Map();
  private lastKey = 0;
  private ttl = DEFAULT_TTL;
  private lengthLimit = DEFAULT_LENGTH_LIMIT;

  protected after() {
    this.name = 'GROUP-CALL-MESSAGES';

    this.rootScope.addEventListener('app_config', (appConfig) => {
      this.ttl = appConfig.group_call_message_ttl ?? DEFAULT_TTL;
      this.lengthLimit = appConfig.group_call_message_length_limit ?? DEFAULT_LENGTH_LIMIT;
    });

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateGroupCallMessage: this.onMessage,
      updateGroupCallEncryptedMessage: this.onEncryptedMessage,
      updateDeleteGroupCallMessages: this.onDeleteMessages
    });
  }

  public getMessages(callId: GroupCallId) {
    return this.messages.get(callId) ?? [];
  }

  private dispatchChanged(callId: GroupCallId) {
    this.rootScope.dispatchEvent('group_call_messages', {callId});
  }

  private add(callId: GroupCallId, message: Omit<GroupCallChatMessage, 'key'>) {
    const added: GroupCallChatMessage = {...message, key: ++this.lastKey};
    const messages = [...this.getMessages(callId), added].sort((a, b) => a.date - b.date);
    this.messages.set(callId, messages.slice(-MAX_MESSAGES));
    this.dispatchChanged(callId);
    return added;
  }

  private remove(callId: GroupCallId, shouldRemove: (message: GroupCallChatMessage) => boolean) {
    const messages = this.getMessages(callId);
    const left = messages.filter((message) => !shouldRemove(message));
    if(left.length === messages.length) return;
    if(left.length) this.messages.set(callId, left);
    else this.messages.delete(callId);
    this.dispatchChanged(callId);
  }

  private removeInTime(callId: GroupCallId, message: GroupCallChatMessage, shownSince: number) {
    const left = shownSince + this.ttl - this.timeManager.getServerTime();
    setTimeout(() => this.remove(callId, (other) => other === message), left * 1000);
  }

  private onMessage = (update: Update.updateGroupCallMessage) => {
    const {id: callId} = update.call as InputGroupCall.inputGroupCall;
    const {id, from_id, date, message: text} = update.message as GroupCallMessage.groupCallMessage;
    // the answer to a join brings the last messages, those whose time is up among them
    if(date + this.ttl <= this.timeManager.getServerTime() || this.getMessages(callId).some((message) => message.id === id)) {
      return;
    }

    const message = this.add(callId, {
      id,
      fromId: this.appPeersManager.getPeerId(from_id),
      date,
      text: {...text, entities: text.entities.filter(isGroupCallMessageEntity)}
    });
    this.removeInTime(callId, message, date);
  };

  // the keys are in the tab that is in the call: it gives the message back decrypted (addDecryptedMessage)
  private onEncryptedMessage = (update: Update.updateGroupCallEncryptedMessage) => {
    this.rootScope.dispatchEvent('group_call_encrypted_message', {
      callId: (update.call as InputGroupCall.inputGroupCall).id,
      fromId: this.appPeersManager.getPeerId(update.from_id),
      data: update.encrypted_message
    });
  };

  public addDecryptedMessage(callId: GroupCallId, fromId: PeerId, data: Uint8Array) {
    const received = deserializeGroupCallMessage(data, Schema.layer);
    // the server cannot see into an encrypted message: its length and its Premium emoji are checked here, as in TDLib
    if(!received || [...received.message.text].length > this.lengthLimit) {
      this.log.warn('unreadable conference message', {callId, fromId});
      return;
    }

    const {randomId, message: text} = received;
    // one member's random ids say nothing of another's
    if(this.getMessages(callId).some((message) => message.fromId === fromId && message.randomId === randomId)) {
      return;
    }

    const isAllowed = (entity: MessageEntity) => entity._ !== 'messageEntityCustomEmoji' ||
      this.appUsersManager.isPremium(fromId.toUserId());
    const date = this.timeManager.getServerTime();
    const message = this.add(callId, {
      fromId,
      date,
      text: {...text, entities: text.entities.filter(isAllowed)},
      encrypted: true,
      randomId
    });
    this.removeInTime(callId, message, date);
  }

  private onDeleteMessages = (update: Update.updateDeleteGroupCallMessages) => {
    this.remove(
      (update.call as InputGroupCall.inputGroupCall).id,
      ({id}) => id !== undefined && update.messages.includes(id)
    );
  };

  /** Shown at once; it is marked when the server does not take it, and its time runs from the answer */
  private async send(
    callId: GroupCallId,
    options: Pick<GroupCallChatMessage, 'fromId' | 'text' | 'encrypted'>,
    request: (message: GroupCallChatMessage) => Promise<unknown>
  ) {
    const message = this.add(callId, {...options, date: this.timeManager.getServerTime(), pending: true});
    try {
      await request(message);
    } catch(err) {
      this.log.error('message not sent', err);
      message.failed = true;
    }

    message.pending = undefined;
    this.dispatchChanged(callId);
    this.removeInTime(callId, message, this.timeManager.getServerTime());
  }

  public sendMessage(callId: GroupCallId, text: TextWithEntities, sendAs: PeerId) {
    const call = this.appGroupCallsManager.getGroupCallInput(callId);
    const randomId = randomLong();
    return this.send(callId, {fromId: sendAs, text}, async(message) => {
      const updates = await this.apiManager.invokeApi('phone.sendGroupCallMessage', {
        call,
        random_id: randomId,
        message: text,
        send_as: this.appPeersManager.getInputPeerById(sendAs)
      });

      const idUpdate = getUpdatesList(updates).find((update): update is Update.updateMessageID => {
        return update._ === 'updateMessageID' && String(update.random_id) === randomId;
      });
      if(idUpdate) {
        // its copy may have come through the updates before the answer
        this.remove(callId, ({id}) => id === idUpdate.id);
        message.id = idUpdate.id;
      }

      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  /** A conference's message, encrypted by the tab that has the keys; `text` is what is shown here */
  public sendEncryptedMessage(callId: GroupCallId, text: TextWithEntities, encryptedMessage: Uint8Array) {
    const call = this.appGroupCallsManager.getGroupCallInput(callId);
    return this.send(callId, {fromId: this.appPeersManager.peerId, text, encrypted: true}, async() => {
      const isSent = await this.apiManager.invokeApi('phone.sendGroupCallEncryptedMessage', {
        call,
        encrypted_message: encryptedMessage
      });
      if(!isSent) throw new Error('The server did not take the message');
    });
  }
}
