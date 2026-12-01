import ChatBubbles from '@components/chat/bubbles';
import Scrollable from '@components/scrollable';
import BubbleGroups from '@components/chat/bubbleGroups';
import {getMiddleware} from '@helpers/middleware';
import {doubleRaf} from '@helpers/schedulers';

/**
 * A list of messages the app deletes from as in a chat: its own deletion (`ChatBubbles.destroyBubble`,
 * `deleteMessagesByIds`), grouping and scroll keeping, with the app's styles, in a 650×600 chat with the spacers
 * above and under the history a chat has.
 */
export type BubbleDeletionMessage = {
  // * the messages of one sender in a row are a group; an incoming group has an avatar by its last message
  fromId: number,
  out?: boolean,
  // * a bubble of this height and nothing else; none: a bubble of a message's parts, its sender's name and its text
  height?: number
};

export function mountBubbleDeletionHarness(messages: BubbleDeletionMessage[]) {
  const wrap = document.createElement('div');
  wrap.className = 'chat active';
  wrap.style.cssText = 'position:fixed;inset:0;width:650px;height:600px;z-index:99999;--chat-width:650px;--chat-bubbles-padding:0px;--chat-padding-top:72px;--chat-padding-bottom:64px';
  wrap.innerHTML = '<div class="bubbles" style="inset:0"><div class="scrollable scrollable-y bubbles-scrollable" style="position:absolute;inset:0;overflow:auto"><div class="bubbles-padding bubbles-padding-top" style="height:72px"></div><div class="bubbles-inner"><div class="bubbles-date-group"><div></div><div></div><div></div></div></div><div class="bubbles-padding bubbles-padding-bottom" style="height:64px"></div></div><div class="bubbles-remover-container"><div class="bubbles-inner bubbles-remover"></div></div></div>';
  document.body.append(wrap);
  const container = wrap.querySelector<HTMLElement>('.bubbles-scrollable');
  const inner = container.querySelector<HTMLElement>('.bubbles-inner');
  // * what Chat.recomputePaddings hands the list: the spacers above and under it
  inner.style.setProperty('--bubbles-padding-height', '136px');
  const dateContainer = {container: inner.querySelector('.bubbles-date-group'), groupsLength: 0};
  const middleware = getMiddleware();
  const chat: any = {
    type: 'chat',
    peerId: 1,
    isOutMessage: (message: {pFlags: {out?: true}}) => !!message.pFlags.out,
    selection: {isSelecting: false}
  };
  const scrollable = Object.assign(Object.create(Scrollable.prototype), {
    container,
    scrollPositionProperty: 'scrollTop',
    scrollSizeProperty: 'scrollHeight',
    onSizeChange() {}
  });
  const remover = wrap.querySelector<HTMLElement>('.bubbles-remover');
  const bubbles = chat.bubbles = Object.assign(Object.create(ChatBubbles.prototype), {
    chat,
    scrollable,
    chatInner: inner,
    remover,
    bubbles: {},
    skippedMids: new Set(),
    hiddenLinksPendingBubbles: new Set(),
    changedMids: new Map(),
    topPaddingHolds: 0,
    findPendingBubbleReplacement() {},
    getMiddleware: () => middleware.get(),
    getRenderedHistory: (): string[] => [],
    getDateForDateContainer: () => ({dateTimestamp: 0}),
    getDateContainerByTimestamp: () => dateContainer,
    deleteEmptyDateGroups() {}
  }) as ChatBubbles;
  const groups = (bubbles as any).bubbleGroups = new BubbleGroups(chat);
  const elements = messages.map(({fromId, out, height}, i) => {
    const bubble = document.createElement('div');
    bubble.className = `bubble ${out ? 'is-out' : 'is-in'} can-have-tail`;
    if(height) {
      bubble.style.cssText = `height:${height}px;min-height:${height}px;margin:0`;
      bubble.innerHTML = `<div class="bubble-content-wrapper">Message ${i}</div>`;
    } else {
      bubble.innerHTML = `<div class="bubble-content-wrapper"><div class="bubble-content"><div class="name colored-name">Sender ${fromId}</div><div class="message">Message ${i}</div></div></div>`;
    }

    bubble.dataset.mid = String(i + 1);
    bubble.dataset.peerId = '1';
    (bubble as any).middlewareHelper = {destroy() {}};
    (bubbles as any).bubbles['1_' + (i + 1)] = bubble;
    groups.prepareForGrouping(bubble, {
      _: 'message', id: i + 1, mid: i + 1, date: 1700000000 + i,
      peerId: 1, fromId, pFlags: out ? {out: true} : {}, message: `Message ${i}`
    } as any, false);
    return bubble;
  });
  groups.mountUnmountGroups([...groups.groupUngrouped()]);
  // * the avatar a group of messages coming in has: not drawn, only as big
  for(const group of groups.groups) {
    if(!group.lastItem.bubble.classList.contains('is-in')) continue;
    const avatarContainer = document.createElement('div');
    avatarContainer.className = 'bubbles-group-avatar-container';
    avatarContainer.innerHTML = '<div class="avatar avatar-40 bubbles-group-avatar" style="background:#7a7"></div>';
    group.container.append(avatarContainer);
  }

  return {
    wrap,
    container,
    inner,
    remover,
    bubbles,
    elements,
    // * laid out and painted: what is put in, and what changes
    settle: doubleRaf,
    destroy() {
      wrap.remove();
      middleware.destroy();
    }
  };
}
