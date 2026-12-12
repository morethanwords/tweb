import copy from '@helpers/object/copy';
import {Message, MessageMedia} from '@layer';
import {hasRichMessageSpoilers} from '@lib/richMessage';
import countEmojiOnly from '@lib/richTextProcessor/countEmojiOnly';

/** Legacy-shell fields that must remain compatible while a Solid message body is updated in place: everything left here requires a shell render. Counters with a way of their own into the bubble (reactions, views and shares, the comments' count, a pin, a widget's source and state) are handled elsewhere: as shell fields, an edit after any of them would render the whole bubble anew. Whether there are views at all is the shell's still */
export function getSolidMessageBodyStructure(message: Message.message) {
  const bigEmoji = getBigEmojiShellSignature(message);
  // Even an empty streamed draft needs a body host that its first visible revision can reuse.
  const hasBodyContent = !!message.pFlags.currentlyTyping || !!message.message || !!message.rich_message;
  const {
    flags: _flags,
    flags2: _flags2,
    id: _id,
    mid: _mid,
    peerId: _peerId,
    fromId: _fromId,
    date: _date,
    random_id: _randomId,
    message: _message,
    entities: _entities,
    totalEntities: _totalEntities,
    rich_message: _richMessage,
    summary_from_language: _summaryFromLanguage,
    edit_date: _editDate,
    reactions: _reactions,
    views,
    forwards: _forwards,
    replies,
    pFlags,
    ...structure
  } = message;
  const {
    currentlyTyping: _currentlyTyping,
    edit_hide: _editHide,
    unread: _unread,
    mentioned: _mentioned,
    media_unread: _mediaUnread,
    silent: _silent,
    offline: _offline,
    pinned: _pinned,
    ...structuralFlags
  } = pFlags;
  return copy({
    ...structure,
    ...(structure.media?._ === 'messageMediaWidget' && {media: getWidgetShellSignature(structure.media)}),
    pFlags: structuralFlags,
    bigEmoji,
    hasBodyContent,
    hasViews: !!views,
    replies: replies && getRepliesShellSignature(replies)
  });
}

function getWidgetShellSignature(media: MessageMedia.messageMediaWidget) {
  const {
    flags: _flags,
    payload: _payload,
    chat_data: _chatData,
    public_data: _publicData,
    public_data_hash: _publicDataHash,
    ...shell
  } = media;
  return shell;
}

function getRepliesShellSignature({pFlags, channel_id}: Message.message['replies']) {
  return {pFlags, channel_id};
}

function getBigEmojiShellSignature(message: Message.message) {
  if(message.pFlags.currentlyTyping || message.media || message.factcheck || !message.message) return;

  const entities = message.totalEntities || message.entities;
  if(!entities?.length) return;

  return countEmojiOnly(message.message, entities) || undefined;
}

export function hasMessageTextSpoilers(message: Message.message) {
  return !!(message.totalEntities || message.entities)?.some((entity) => entity._ === 'messageEntitySpoiler') ||
    hasRichMessageSpoilers(message.rich_message);
}
