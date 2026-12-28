import type {Message, Poll, PollResults, DocumentAttribute} from '@layer';
import {SEND_WHEN_ONLINE_TIMESTAMP} from '@appManagers/constants';
import I18n, {LangPackKey} from '@lib/langPack';

const label = (key: LangPackKey, ...args: (string | number)[]) => I18n.format(key, true, args);
const validCount = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

export type AccessiblePollSnapshot = {poll: Poll, results: PollResults};

export function accessiblePollDetails({poll, results}: AccessiblePollSnapshot) {
  const flags = poll.pFlags;
  const parts = [
    label(flags.closed ? 'Chat.Poll.Type.Closed' : flags.quiz ? (flags.public_voters ? 'Chat.Poll.Type.Quiz' : 'Chat.Poll.Type.AnonymousQuiz') :
      (flags.public_voters ? 'Chat.Poll.Type.Public' : 'Chat.Poll.Type.Anonymous'))
  ];
  parts.push(label(flags.multiple_choice ? 'NewPoll.MultipleChoice' : 'AccDescr.PollSingleAnswer'));
  // Telegram can hide result information until closure. Never expose it through
  // the message's name, even when the API returned a cached result.
  if(flags.hide_results_until_close && !flags.closed && !flags.creator) {
    parts.push(label('AccDescr.PollResultsHidden'));
  } else if(validCount(results.total_voters)) {
    parts.push(results.total_voters ? label(flags.quiz ? 'Chat.Quiz.MembersAnswered' : 'Chat.Poll.MembersVoted', results.total_voters) :
      label(flags.closed ? 'Chat.Poll.TotalVotesResultEmpty' : 'Chat.Poll.TotalVotesEmpty'));
  }
  if(poll.chosenIndexes?.length || results.results?.some((r) => r.pFlags.chosen)) {
    parts.push(label('AccDescr.PollVoted'));
  }
  return parts;
}

/** Unigram and Desktop announce the poll type before its question; Android
 * announces the question first. A caption is separate from both, and result
 * metadata follows the content. Independent answer controls retain their own names. */
export function accessiblePollSummary(message: Message.message, snapshot: AccessiblePollSnapshot, mobile = false, displayed?: {question?: string, caption?: string}) {
  const question = displayed?.question ?? snapshot.poll.question.text;
  const caption = displayed?.caption ?? (message.message || '');
  const [type, choice, ...results] = accessiblePollDetails(snapshot);
  return [...(mobile ? [question, type] : [type, question]), choice, caption, ...results].filter(Boolean);
}

export function accessibleDuration(seconds?: number) {
  if(typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.max(1, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  const secs = total % 60;
  return [hours && label('Hours', hours), minutes && label('Minutes', minutes),
    secs && label('Seconds', secs)].filter(Boolean).join(' ');
}

export function accessibleAlbumDetails(messages: Message.message[]) {
  if(messages.length < 2) return [];
  let photos = 0, videos = 0, files = 0;
  for(const {media} of messages) {
    if(media?._ === 'messageMediaPhoto') photos++;
    else if(media?._ === 'messageMediaDocument' && media.document?._ === 'document') {
      if(media.document.type === 'video' || media.pFlags.video) videos++;
      else files++;
    }
  }
  return [photos && label('Photos', photos), videos && label('Videos', videos), files && label('Files', files)].filter(Boolean) as string[];
}

/** Additional visible message metadata, not a second rendering of the body. */
export function accessibleMessageDetails(message: Message.message, options: {
  grouped?: Message.message[],
  groupedFileCount?: number,
  transcript?: string,
  mediaUnread?: boolean
} = {}) {
  const parts: string[] = [];
  const media = message.media;
  // wrapMessageForReply supplies a venue title, not its address. Include the
  // visible address before mobile grouping suppresses duplicate static text.
  if(media?._ === 'messageMediaVenue' && media.address) parts.push(media.address);
  if(options.groupedFileCount && options.groupedFileCount > 1) parts.push(label('Files', options.groupedFileCount));
  else if(options.grouped?.length) parts.push(...accessibleAlbumDetails(options.grouped));

  if(media?._ === 'messageMediaDocument' && media.document?._ === 'document' && !options.grouped?.length && !options.groupedFileCount) {
    const doc = media.document;
    const audio = doc.attributes?.find((attribute): attribute is DocumentAttribute.documentAttributeAudio =>
      attribute._ === 'documentAttributeAudio');
    const video = doc.attributes?.find((attribute): attribute is DocumentAttribute.documentAttributeVideo =>
      attribute._ === 'documentAttributeVideo');
    const voice = doc.type === 'voice' || media.pFlags.voice || audio?.pFlags.voice;
    const round = doc.type === 'round' || media.pFlags.round || video?.pFlags.round_message;
    const duration = accessibleDuration(doc.duration ?? audio?.duration ?? video?.duration);
    if(duration && (voice || round || doc.type === 'video' || doc.type === 'audio' || doc.type === 'gif' || media.pFlags.video || audio || video)) {
      parts.push(label('AccDescr.MediaDuration', duration));
    }
    if(voice || round) {
      parts.push(label((options.mediaUnread ?? !!message.pFlags.media_unread) ? 'AccDescr.MediaNotPlayed' : 'AccDescr.MediaPlayed'));
      if(options.transcript) parts.push(label('AccDescr.VoiceTranscript', options.transcript));
    }
  }
  return parts;
}

export function accessibleMessageCounters(message: Message.message) {
  const parts: string[] = [];
  if(validCount(message.views)) parts.push(label('Views', message.views));
  if(validCount(message.replies?.replies)) {
    parts.push(label(message.replies.pFlags.comments ? 'Comments' : 'AccDescr.MessageReplies', message.replies.replies));
  }
  if(validCount(message.forwards) && message.forwards > 0) parts.push(label('SharesTooltip', message.forwards));
  if(message.post_author) parts.push(label('AccDescr.MessageAuthor', message.post_author));
  return parts;
}

export function accessibleScheduledDate(message: Message.message, date: string) {
  if(!message.pFlags.is_scheduled) return date;
  if(message.date === SEND_WHEN_ONLINE_TIMESTAMP) return label('MessageScheduledUntilOnline');
  if(message.pFlags.video_processing_pending) return label('AccDescr.ScheduledVideoProcessing');
  return date ? label('Chat.Date.ScheduledFor', date) : label('AccDescr.MessageScheduled');
}

export type AccessibleDeliveryState = 'sending' | 'error' | 'sent' | 'read' | undefined;

/** Use the message's own direction, not whether the visual bubble has ticks.
 * In-progress/failed sends and scheduled messages have no successful sent date.
 * Read receipts are meaningful only for outgoing non-channel, non-saved messages. */
export function accessibleMessageTiming(message: Message.message, date: string, delivery: AccessibleDeliveryState, reportReceipt: boolean) {
  if(message.pFlags.out && delivery === 'sending') return [label('AccDescr.MessageSending')];
  if(message.pFlags.out && delivery === 'error') return [label('AccDescr.MessageSendFailed')];
  if(message.pFlags.is_scheduled) return [accessibleScheduledDate(message, date)];
  const parts = date ? [label(message.pFlags.out ? 'AccDescrSentDate' : 'AccDescrReceivedDate', date)] : [];
  if(message.pFlags.out && reportReceipt && !message.pFlags.post && (delivery === 'read' || delivery === 'sent')) {
    parts.push(label(delivery === 'read' ? 'AccDescr.MessageRead' : 'AccDescr.MessageUnread'));
  }
  return parts;
}

/** Read only the currently expanded transcript; collapsed text remains hidden. */
export function visibleVoiceTranscript(bubble: HTMLElement) {
  const transcript = bubble.querySelector<HTMLElement>('.audio-transcribed-text:not(.hide):not(.is-error):not([aria-busy="true"])');
  if(!transcript || transcript.closest('[hidden], [inert], [aria-hidden="true"], .reply')) return '';
  return transcript.textContent?.trim() || '';
}


/** Read the existing localized forward label without unrelated via-bot or
 * timestamp text. Saved/channel/grouped messages sometimes omit that label
 * visually: use the authoritative forward origin in those cases. */
export function accessibleForwardPreview(bubble: HTMLElement, forwarded: boolean, origin?: string, author?: string) {
  const rendered = Array.from(bubble.querySelectorAll<HTMLElement>('.name .bubble-name-forwarded'))
  .find(element => element.closest('.bubble') === bubble && !element.closest('.reply'))?.textContent?.trim();
  if(rendered) return rendered;
  if(!forwarded) return '';
  if(origin) return author ? label('ForwardedFromAuthor', origin, author) : label('ForwardedFrom', origin);
  return label('ForwardedMessageCount', 1);
}

/** Only the actual preview produced by MessageRender.setReply is a reply.
 * Other widgets (quiz explanations, previous edits, quotes) reuse .reply styles. */
export function accessibleReplyPreview(bubble: HTMLElement) {
  const reply = bubble.querySelector('.reply[data-message-a11y-reply]');
  const recipient = reply?.querySelector('.reply-title')?.textContent?.trim();
  const original = reply?.querySelector('.reply-subtitle');
  const originalText = original?.textContent?.trim() || '';
  return {recipient, originalText};
}
