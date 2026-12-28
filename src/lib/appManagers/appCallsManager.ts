import {getEnvironment} from '@environment/utils';
import safeReplaceObject from '@helpers/object/safeReplaceObject';
import {nextRandomUint} from '@helpers/random';
import {
  InputGroupCall,
  InputPhoneCall,
  MessagesDhConfig,
  PhoneCall,
  PhoneCallDiscardReason,
  PhoneCallProtocol,
  PhonePhoneCall,
  Updates
} from '@layer';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import appTabsManager from '@appManagers/appTabsManager';
import compareTabsByLastUse from '@appManagers/utils/tabs/compareTabsByLastUse';
import {AppManager} from '@appManagers/manager';

export type CallId = PhoneCall['id'];

export type MyPhoneCall = Exclude<PhoneCall, PhoneCall.phoneCallEmpty | PhoneCall.phoneCallDiscarded>;

export class AppCallsManager extends AppManager {
  private calls: Map<CallId, MyPhoneCall>;

  protected after() {
    this.calls = new Map();

    if(!getEnvironment().IS_CALL_SUPPORTED) {
      return;
    }

    this.apiUpdatesManager.addMultipleEventsListeners({
      updatePhoneCall: (update) => {
        this.saveCall(update.phone_call);
      },

      updatePhoneCallSignalingData: (update) => {
        this.log('signaling data', update.phone_call_id, update.data?.length);
        this.rootScope.dispatchEvent('call_signaling', {callId: update.phone_call_id, data: update.data});
      },

      updateGroupCallChainBlocks: (update) => {
        if(update.call._ !== 'inputGroupCall') return;
        this.log('chain blocks', update.call.id, {subChainId: update.sub_chain_id, blocks: update.blocks?.length, nextOffset: update.next_offset});
        this.rootScope.dispatchEvent('group_call_chain_blocks', {
          callId: update.call.id,
          subChainId: update.sub_chain_id,
          blocks: update.blocks,
          nextOffset: update.next_offset
        });
      }
    });
  }

  public computeKey(g_b: Uint8Array, a: Uint8Array, p: Uint8Array) {
    this.log('computeKey (DH)');
    return this.cryptoWorker.invokeCrypto('compute-dh-key', g_b, a, p);
  }

  public saveCall(call: PhoneCall) {
    if(call._ === 'phoneCallRequested') {
      // the tab compares the request's age by the device's clock: a clock ahead of the server's would drop every incoming call
      call.date -= this.timeManager.getServerTimeOffset();
    }

    const isDiscarded = call._ === 'phoneCallDiscarded';
    this.log('saveCall', call.id, call._, isDiscarded ? (call as PhoneCall.phoneCallDiscarded).reason?._ : undefined);
    const oldCall = this.calls.get(call.id);
    if(oldCall) {
      // The callee's device can get the call before phone.requestCall is answered: the answer does not say so.
      if(call._ === 'phoneCallWaiting' && oldCall._ === 'phoneCallWaiting') {
        call.receive_date ??= oldCall.receive_date;
      }

      safeReplaceObject(oldCall, call);

      if(isDiscarded) {
        this.calls.delete(call.id);
      }

      call = oldCall;
    } else if(!isDiscarded) {
      this.calls.set(call.id, call as any);
    }

    // A ringing request goes to one tab only, the one used last; every later state goes to ALL tabs (routing it by idle time lost phoneCallDiscarded / phoneCall when another tab was focused mid-call).
    if(call._ !== 'phoneCallRequested') {
      this.rootScope.dispatchEvent('call_update', call);
      return call;
    }

    const tabs = appTabsManager.getTabs();
    tabs.sort((a, b) => compareTabsByLastUse(a.state, b.state));
    const tab = tabs.find((tab) => tab.state.accountNumber === this.getAccountNumber());
    const anyTab = tabs[0];

    if(tab) {
      MTProtoMessagePort.getInstance<false>().invokeVoid('event', {
        name: 'call_update',
        args: [call],
        accountNumber: this.getAccountNumber()
      }, tab.source);
    } else if(anyTab) {
      // * no tab shows the account: the one used last shows the call - to no tab in particular, every tab would
      MTProtoMessagePort.getInstance<false>().invokeVoid('callNotification', {
        callerId: call.admin_id,
        callId: call.id,
        accountNumber: this.getAccountNumber(),
        video: call.pFlags.video
      }, anyTab.source);
    }

    return call;
  }

  public getCall(callId: CallId) {
    return this.calls.get(callId);
  }

  public getCallInput(id: CallId): InputPhoneCall {
    const call = this.getCall(id);
    if(!call) {
      throw new Error(`Unknown call ${id}`);
    }

    return {
      _: 'inputPhoneCall',
      id: call.id,
      access_hash: call.access_hash
    };
  }

  public savePhonePhoneCall(phonePhoneCall: PhonePhoneCall) {
    this.appUsersManager.saveApiUsers(phonePhoneCall.users);
    return this.saveCall(phonePhoneCall.phone_call);
  }

  private async saveAcceptedPhonePhoneCall(
    phonePhoneCall: PhonePhoneCall,
    video?: boolean
  ): Promise<PhoneCall> {
    try {
      return this.savePhonePhoneCall(phonePhoneCall);
    } catch(error) {
      // The RPC already changed server state. Discard its exact call if local processing fails or it can stay live without a local instance.
      const call = phonePhoneCall.phone_call;
      if(call._ !== 'phoneCallEmpty' && call._ !== 'phoneCallDiscarded') {
        try {
          await this.discardCallInput(
            {_: 'inputPhoneCall', id: call.id, access_hash: call.access_hash},
            0,
            {_: 'phoneCallDiscardReasonHangup'},
            video
          );
        } catch(rollbackError) {
          this.log.warn('accepted P2P call rollback failed', rollbackError);
        }
      }
      throw error;
    }
  }

  public generateDh() {
    this.log('generateDh');
    return this.apiManager.invokeApi('messages.getDhConfig', {
      version: 0,
      random_length: 256
    }).then((dhConfig) => {
      return this.cryptoWorker.invokeCrypto('generate-dh', dhConfig as MessagesDhConfig.messagesDhConfig);
    });
  }

  public sendSignalingData(callId: CallId, data: Uint8Array) {
    this.log('sendSignalingData', callId, {bytes: data.length});
    return this.apiManager.invokeApi('phone.sendSignalingData', {
      peer: this.getCallInput(callId),
      data
    });
  }

  public receivedCall(callId: CallId) {
    this.log('receivedCall', callId);
    return this.apiManager.invokeApi('phone.receivedCall', {
      peer: this.getCallInput(callId)
    });
  }

  public async requestCall(userId: UserId, protocol: PhoneCallProtocol, g_a_hash: Uint8Array, video?: boolean) {
    this.log('requestCall', userId, {video});
    const phonePhoneCall = await this.apiManager.invokeApi('phone.requestCall', {
      user_id: this.appUsersManager.getUserInput(userId),
      protocol: protocol,
      video: video,
      random_id: nextRandomUint(32),
      g_a_hash: g_a_hash
    });

    return this.saveAcceptedPhonePhoneCall(phonePhoneCall, video);
  }

  public async acceptCall(callId: CallId, protocol: PhoneCallProtocol, g_b: Uint8Array, video?: boolean) {
    this.log('acceptCall', callId);
    const phonePhoneCall = await this.apiManager.invokeApi('phone.acceptCall', {
      peer: this.getCallInput(callId),
      protocol,
      g_b
    });

    return this.saveAcceptedPhonePhoneCall(phonePhoneCall, video);
  }

  public async confirmCall(
    callId: CallId,
    protocol: PhoneCallProtocol,
    g_a: Uint8Array,
    keyFingerprint: string,
    video?: boolean
  ) {
    this.log('confirmCall', callId);
    const phonePhoneCall = await this.apiManager.invokeApi('phone.confirmCall', {
      peer: this.getCallInput(callId),
      protocol,
      g_a,
      key_fingerprint: keyFingerprint
    });

    return this.saveAcceptedPhonePhoneCall(phonePhoneCall, video);
  }

  public async discardCall(
    callId: CallId,
    duration: number,
    reason: PhoneCallDiscardReason,
    video?: boolean
  ) {
    this.log('discardCall', callId, {duration, reason: reason?._, video});
    if(!this.getCall(callId)) {
      this.log.warn('discardCall: unknown call', callId);
      return;
    }

    return this.discardCallInput(this.getCallInput(callId), duration, reason, video);
  }

  private async discardCallInput(
    peer: InputPhoneCall,
    duration: number,
    reason: PhoneCallDiscardReason,
    video?: boolean
  ): Promise<void> {
    const updates = await this.apiManager.invokeApi('phone.discardCall', {
      video,
      peer,
      duration,
      reason,
      connection_id: '0'
    });

    this.apiUpdatesManager.processUpdateMessage(updates);
  }


  public saveCallDebug(peer: InputPhoneCall, debug: string) {
    this.log('saveCallDebug', peer.id, {bytes: debug.length});
    return this.apiManager.invokeApi('phone.saveCallDebug', {
      peer,
      debug: {
        _: 'dataJSON',
        data: debug
      }
    });
  }

  public async saveCallLog(peer: InputPhoneCall, log: Blob) {
    this.log('saveCallLog', peer.id, {bytes: log.size});
    const file = await this.apiFileManager.upload({file: log, fileName: 'log.txt.gz'});
    return this.apiManager.invokeApi('phone.saveCallLog', {
      peer,
      file
    });
  }

  public async setCallRating(peer: InputPhoneCall, rating: number, comment: string, userInitiative?: boolean) {
    this.log('setCallRating', peer.id, {rating, userInitiative});
    const updates = await this.apiManager.invokeApi('phone.setCallRating', {
      peer,
      rating,
      comment,
      user_initiative: userInitiative
    });

    this.apiUpdatesManager.processUpdateMessage(updates);
  }


  public async inviteConferenceCallParticipant(
    call: InputGroupCall,
    userId: UserId,
    video?: boolean
  ): Promise<Updates> {
    this.log('inviteConferenceCallParticipant', 'id' in call ? call.id : call._, userId, {video});
    const updates = await this.apiManager.invokeApi('phone.inviteConferenceCallParticipant', {
      video,
      call,
      user_id: this.appUsersManager.getUserInput(userId)
    });
    // * calling them from here, before the answer's updates: a join or an edit among them settles the row
    try {
      this.appGroupCallsManager.registerConferenceInvite(call, userId, updates);
    } catch(error) {
      this.log.error('invite conference participant registration failed after RPC acceptance', error);
    }
    try {
      this.apiUpdatesManager.processUpdateMessage(updates);
    } catch(error) {
      this.log.error('invite conference participant update processing failed after RPC acceptance', error);
    }
    return updates;
  }

  public async declineConferenceCallInvite(msgId: number): Promise<Updates> {
    this.log('declineConferenceCallInvite', msgId);
    const updates = await this.apiManager.invokeApi('phone.declineConferenceCallInvite', {
      msg_id: msgId
    });
    try {
      this.apiUpdatesManager.processUpdateMessage(updates);
    } catch(error) {
      this.log.error('decline conference invite update processing failed after RPC acceptance', error);
    }
    return updates;
  }

  // `block` is local-format (like every client→server `block`); it must drop `ids` AND carry the rotated shared key for the survivors, or the removed identity keeps a valid key.
  public async deleteConferenceCallParticipants(opts: {
    call: InputGroupCall;
    ids: Array<string | number>;
    block: Uint8Array;
    onlyLeft?: boolean;
    kick?: boolean;
  }): Promise<Updates> {
    this.log('deleteConferenceCallParticipants', 'id' in opts.call ? opts.call.id : opts.call._, {ids: opts.ids, kick: opts.kick, onlyLeft: opts.onlyLeft});
    const updates = await this.apiManager.invokeApi('phone.deleteConferenceCallParticipants', {
      only_left: opts.onlyLeft,
      kick: opts.kick,
      call: opts.call,
      ids: opts.ids,
      block: opts.block
    });
    try {
      this.apiUpdatesManager.processUpdateMessage(updates);
    } catch(error) {
      this.log.error('delete conference participants update processing failed after RPC acceptance', error);
    }
    return updates;
  }

  public async sendConferenceCallBroadcast(
    call: InputGroupCall,
    block: Uint8Array
  ): Promise<Updates> {
    this.log('sendConferenceCallBroadcast', 'id' in call ? call.id : call._, {bytes: block?.length});
    const updates = await this.apiManager.invokeApi('phone.sendConferenceCallBroadcast', {
      call,
      block
    });
    try {
      this.apiUpdatesManager.processUpdateMessage(updates);
    } catch(error) {
      this.log.error('send conference broadcast update processing failed after RPC acceptance', error);
    }
    return updates;
  }

  public getGroupCallChainBlocks(
    call: InputGroupCall,
    subChainId: number,
    offset: number,
    limit: number
  ) {
    this.log('getGroupCallChainBlocks', 'id' in call ? call.id : call._, {subChainId, offset, limit});
    return this.apiManager.invokeApi('phone.getGroupCallChainBlocks', {
      call,
      sub_chain_id: subChainId,
      offset,
      limit
    });
  }
}
