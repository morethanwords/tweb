import {GroupCall, InputGroupCall, Update, Updates} from '@layer';
import sameInputGroupCall from '@lib/calls/helpers/sameInputGroupCall';

type ActiveGroupCallUpdate = Update.updateGroupCall & {call: GroupCall.groupCall};

export function getUpdatesList(updates: Updates): Update[] {
  switch(updates._) {
    case 'updates':
    case 'updatesCombined':
      return updates.updates;
    case 'updateShort':
      return [updates.update];
    default:
      return [];
  }
}

export function groupCallToInput(call: GroupCall.groupCall): InputGroupCall.inputGroupCall {
  return {_: 'inputGroupCall', id: call.id, access_hash: call.access_hash};
}

export function findGroupCallChainUpdate(
  updates: Updates,
  subChainId: number,
  requestedCall: InputGroupCall,
  expectedCanonicalInput?: InputGroupCall.inputGroupCall
): Update.updateGroupCallChainBlocks | undefined {
  const expectedCall = requestedCall._ === 'inputGroupCall' ? requestedCall : expectedCanonicalInput;
  if(!expectedCall) return;

  return getUpdatesList(updates).find((update): update is Update.updateGroupCallChainBlocks => {
    return update._ === 'updateGroupCallChainBlocks' &&
      update.sub_chain_id === subChainId &&
      sameInputGroupCall(update.call, expectedCall);
  });
}

function getActiveGroupCallUpdates(updates: Updates): ActiveGroupCallUpdate[] {
  return getUpdatesList(updates).filter(
    (update): update is ActiveGroupCallUpdate => update._ === 'updateGroupCall' && update.call._ === 'groupCall'
  );
}

export function getInputGroupCallFromUpdates(updates: Updates): InputGroupCall.inputGroupCall | undefined {
  const calls = getActiveGroupCallUpdates(updates);
  if(!calls.length) return;

  const uniqueIds = new Set(calls.map(({call}) => String(call.id)));
  if(uniqueIds.size !== 1) return;
  return groupCallToInput(calls[calls.length - 1].call);
}

/** A call created without the join flags carries no chain update, so its `updateGroupCall` is matched by id. */
export function getGroupCallInviteLinkFromUpdates(
  updates: Updates,
  call: InputGroupCall.inputGroupCall
): string | undefined {
  return getActiveGroupCallUpdates(updates)
  .find(({call: found}) => String(found.id) === String(call.id))
  ?.call.invite_link;
}

/** A lone updateGroupCall is no proof it belongs to a requested slug/message: resolve only when the same container links it to a chain update naming the canonical call. */
export function findResolvedGroupCallUpdate(
  updates: Updates,
  requestedCall: InputGroupCall,
  expectedCall?: InputGroupCall.inputGroupCall
): ActiveGroupCallUpdate | undefined {
  const calls = getActiveGroupCallUpdates(updates);
  const expected = requestedCall._ === 'inputGroupCall' ? requestedCall : expectedCall;

  // Slug/message references carry no canonical identity: without the expected id+access_hash a mixed container could promote an unrelated call.
  if(!expected) return;
  for(let index = calls.length - 1; index >= 0; --index) {
    if(sameInputGroupCall(groupCallToInput(calls[index].call), expected)) {
      return calls[index];
    }
  }
}
