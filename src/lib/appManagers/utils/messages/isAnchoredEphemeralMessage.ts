import type {Message} from '@layer';

export type AnchoredEphemeralMessage = Message.message & {
  ephemeral_id: number,
  ephemeral_receiver_id: UserId
};

/** An ordinary message whose content an ephemeral one (`anchor_msg_id`) stands in for: deliberately NOT `isEphemeralMessage`, which means a message that exists only as an ephemeral one */
export default function isAnchoredEphemeralMessage(message: unknown): message is AnchoredEphemeralMessage {
  const value = message as Partial<AnchoredEphemeralMessage>;
  return value?._ === 'message' &&
    !!value.pFlags?.ephemeral_anchored &&
    value.ephemeral_id !== undefined;
}
