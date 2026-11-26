import {makeFullMid} from '@appManagers/utils/messages/fullMid';

/** The message a bubble (or an item of an album) stands for, by the ids it carries. */
export default function getBubbleFullMid(bubble: HTMLElement) {
  if(!bubble) return;
  const mid = bubble.dataset.mid;
  if(mid === undefined) return;
  return makeFullMid(bubble.dataset.peerId.toPeerId(), +mid);
}
