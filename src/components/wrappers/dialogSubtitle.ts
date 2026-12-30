import type {MyDraftMessage} from '@appManagers/appDraftsManager';
import type {MyMessage} from '@appManagers/appMessagesManager';
import getFwdFromName from '@appManagers/utils/messages/getFwdFromName';
import type {Middleware} from '@helpers/middleware';
import Icon from '@components/icon';
import type {
  WrapMessageForReplyOptions
} from '@components/wrappers/messageForReply';
import type {WrapRichTextOptions} from '@lib/richTextProcessor/wrapRichText';
import rootScope from '@lib/rootScope';
import {i18n} from '@lib/langPack';
import isRTL from '@helpers/string/isRTL';

type MiddlewarePromise = <T>(value: T) => T;
type MessageRenderer = typeof import(
  '@components/wrappers/messageForReply'
)['default'];
type PeerTitleRenderer = typeof import(
  '@components/wrappers/peerTitle'
)['default'];

export default async function renderDialogSubtitleParts(options: {
  peerId: PeerId,
  isSaved: boolean,
  isSearch?: boolean,
  lastMessage?: MyMessage,
  draftMessage?: MyDraftMessage,
  noForwardIcon?: boolean,
  mediaParts?: (Promise<HTMLElement> | HTMLElement)[],
  highlightWord?: string,
  withoutMediaType?: boolean,
  withoutMessageIcon?: boolean,
  prependPeerId?: PeerId,
  /** The topic of `peerId` the message is in */
  prependThreadId?: number,
  middleware: MiddlewarePromise,
  wrapMiddleware?: Middleware,
  textColor: string,
  messageRenderer?: MessageRenderer,
  peerTitleRenderer?: PeerTitleRenderer
}) {
  const {
    peerId,
    isSaved,
    lastMessage,
    draftMessage,
    highlightWord,
    noForwardIcon,
    middleware,
    textColor
  } = options;
  const myId = rootScope.myId;
  const wrapMessageForReply = options.messageRenderer ||
    (await import('@components/wrappers/messageForReply')).default;
  const willPrepend: (Promise<HTMLElement> | HTMLElement)[] = [];
  const businessBotId = lastMessage?._ === 'message' && lastMessage.via_business_bot_id;
  let icon: Icon | undefined;
  let showSavedSender = false;

  if(draftMessage) {
  } else if(
    lastMessage?._ === 'message' &&
    (lastMessage.fwdFromId || (lastMessage.fwd_from?.from_name && !lastMessage.fwd_from.pFlags.imported)) &&
    !isSaved &&
    !noForwardIcon
  ) {
    // * Saved Messages name whose message it is instead of the arrow, one's own keeps the arrow (as iOS);
    // * a row of the search in it has that name for its title
    showSavedSender = !options.isSearch && !businessBotId && peerId === myId && lastMessage.fromId !== myId;
    if(!showSavedSender) icon = 'forward_filled';
  } else if(
    lastMessage?._ === 'message' &&
    lastMessage.reply_to?._ === 'messageReplyStoryHeader'
  ) {
    icon = 'storyreply';
  }

  if(icon) {
    willPrepend.push(Icon(
      icon,
      'dialog-subtitle-ico',
      'dialog-subtitle-ico-' + icon
    ));
  }
  if(options.mediaParts?.length) {
    willPrepend.push(...options.mediaParts);
  }

  const names: (Promise<HTMLElement> | HTMLElement)[] = [];
  const withChatName = !!(options.prependPeerId || options.prependThreadId);
  let draftLabel: HTMLElement | undefined;

  if(draftMessage) {
    const span = document.createElement('span');
    span.classList.add('danger');
    const replyOnly = draftMessage.reply_to?._ === 'inputReplyToMessage' && !draftMessage.message && !draftMessage.rich_message;
    span.append(i18n('Draft'));
    if(!replyOnly) span.append(': ');
    draftLabel = span;
  } else if(
    lastMessage?._ === 'message' &&
    (businessBotId || showSavedSender || (peerId.isAnyChat() && peerId !== lastMessage.fromId))
  ) {
    const span = document.createElement('span');
    span.classList.add('primary-text');
    const senderPeerId = businessBotId ? (businessBotId as UserId).toPeerId(false) : lastMessage.fromId;

    if(senderPeerId === myId) {
      span.append(i18n('FromYou'));
      names.push(span);
    } else {
      const title = Promise.resolve(options.peerTitleRenderer)
      .then(async(wrapPeerTitle) => {
        return wrapPeerTitle ||
          (await import('@components/wrappers/peerTitle')).default;
      })
      .then((wrapPeerTitle) => {
        return middleware(wrapPeerTitle({
          peerId: senderPeerId,
          fromName: showSavedSender ? getFwdFromName(lastMessage.fwd_from!) : undefined,
          onlyFirstName: !senderPeerId?.isAnyChat()
        }));
      })
      .then((element) => {
        span.prepend(element);
        return span;
      });

      names.push(title);
    }

    if(!withChatName) span.append(': ');
  }

  if(withChatName) {
    const span = document.createElement('span');
    span.classList.add('primary-text');
    const title = Promise.resolve(options.peerTitleRenderer)
    .then(async(wrapPeerTitle) => {
      return wrapPeerTitle ||
        (await import('@components/wrappers/peerTitle')).default;
    })
    .then((wrapPeerTitle) => {
      return middleware(wrapPeerTitle({
        peerId: options.prependPeerId || peerId,
        threadId: options.prependThreadId,
        dialog: !options.prependThreadId
      }));
    })
    .then((element) => {
      span.prepend(element);
      return span;
    });
    // * the arrow is a part of its own so it keeps sitting BETWEEN the names —
    // * inside a name's own isolate an RTL title would push it to the front
    const arrow = Icon(
      'next',
      'inline-icon',
      'dialog-subtitle-arrow',
      'primary-text'
    );

    if(names.length) {
      names.push(arrow, title);
      span.append(': ');
    } else {
      names.push(title, arrow);
    }
  }

  if(draftLabel) {
    names.push(draftLabel);
  }

  willPrepend.unshift(...names);

  const wrapOptions: Partial<
    WrapMessageForReplyOptions & WrapRichTextOptions
  > = {textColor, middleware: options.wrapMiddleware, compact: 'list'};
  let wrapResult: ReturnType<typeof wrapMessageForReply> | undefined;
  if(highlightWord && lastMessage?._ === 'message' && lastMessage.message) {
    wrapResult = wrapMessageForReply({
      ...wrapOptions,
      message: lastMessage,
      // * the found one's own caption, not the album's
      usingMids: [lastMessage.mid!],
      highlightWord,
      withoutMediaType: options.withoutMediaType,
      withoutMessageIcon: options.withoutMessageIcon
    });
  } else if(draftMessage) {
    wrapResult = wrapMessageForReply({
      ...wrapOptions,
      message: draftMessage
    });
  } else if(lastMessage) {
    wrapResult = wrapMessageForReply({
      ...wrapOptions,
      message: lastMessage,
      withoutMediaType: options.withoutMediaType,
      withoutMessageIcon: options.withoutMessageIcon
    });
  }

  const fragment = wrapResult ? await middleware(wrapResult) : document.createDocumentFragment();
  const resolvedPrepend: HTMLElement[] = willPrepend.length ?
    await middleware(Promise.all(willPrepend)) :
    [];

  return [...resolvedPrepend, fragment].map((part, idx, parts) => {
    const span = document.createElement('span');
    span.classList.add('dialog-subtitle-span');
    // The row skips isolates when choosing which end to elide. A lone message must set its direction.
    if(parts.length > 1) span.dir = 'auto';
    span.append(part);
    if(idx === parts.length - 1) {
      span.classList.add('dialog-subtitle-span-last');
      // told, not `auto`: the styles cut a message read the other way than its row by its own end
      if(parts.length > 1) span.dir = isRTL(span.textContent!) ? 'rtl' : 'ltr';
    }
    return span;
  });
}
