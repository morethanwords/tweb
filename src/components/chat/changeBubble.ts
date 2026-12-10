import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export type ChangeBubbleOptions = {
  // * it grows down from where it stands (a message opened at its "Read more"): its top stays where it is and what is
  // * under it goes down, instead of the view keeping what is at its end
  downward?: boolean
};

/**
 * A change of what an element shows that makes its message's bubble bigger or smaller (a voice message's text coming
 * or going): made as the chat makes the changes of its bubbles, shown changing (`ChatBubbles.changeBubble`). Out of a
 * chat's bubbles (a reply's quote, the media viewer) it is made at once.
 * @returns the change made, and shown to its end
 */
export default function changeBubble(element: HTMLElement, callback: () => void, options?: ChangeBubbleOptions): Promise<void> {
  const bubbles = hotReloadGuard.appImManager?.chats.find((chat) => chat.bubbles?.chatInner.contains(element))?.bubbles;
  if(bubbles) return bubbles.changeBubble(element, callback, options);
  callback();
  return Promise.resolve();
}
