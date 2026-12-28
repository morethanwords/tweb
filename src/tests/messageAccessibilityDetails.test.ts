// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, expect, it, vi} from 'vitest';
import type {Message, MessageMedia, Poll, PollResults} from '@layer';
import {SEND_WHEN_ONLINE_TIMESTAMP} from '@appManagers/constants';
import {
  accessibleAlbumDetails, accessibleDuration, accessibleMessageCounters,
  accessibleMessageDetails, accessiblePollSummary, accessiblePollDetails, accessibleReplyPreview, accessibleScheduledDate, accessibleMessageTiming, accessibleForwardPreview, visibleVoiceTranscript
} from '@components/chat/messageAccessibilityDetails';

vi.mock('@lib/langPack', () => ({
  default: {format: (key: string, _plain: boolean, args: (string | number)[]) => [key, ...args].join(':')}
}));

const message = (overrides: Partial<Message.message> = {}): Message.message => ({
  _: 'message', id: 1, peer_id: {_: 'peerUser', user_id: 1}, date: 1,
  pFlags: {}, message: '', ...overrides
});
const poll = (flags: Poll['pFlags'] = {}): Poll => ({
  _: 'poll', id: '1', question: {_: 'textWithEntities', text: 'Question', entities: []},
  answers: [], hash: '0', pFlags: flags
});
const results = (total_voters?: number): PollResults => ({_: 'pollResults', pFlags: {}, total_voters});

afterEach(() => document.body.replaceChildren());

it('distinguishes public, anonymous, quiz, closed and multiple-choice polls without repeating the question', () => {
  expect(accessiblePollDetails({poll: poll({public_voters: true, multiple_choice: true}), results: results(3)}))
  .toEqual(['Chat.Poll.Type.Public', 'NewPoll.MultipleChoice', 'Chat.Poll.MembersVoted:3']);
  expect(accessiblePollDetails({poll: poll({quiz: true, closed: true}), results: results(5)}))
  .toEqual(['Chat.Poll.Type.Closed', 'AccDescr.PollSingleAnswer', 'Chat.Quiz.MembersAnswered:5']);
  expect(accessiblePollDetails({poll: poll({quiz: true, public_voters: true}), results: results()}))
  .toEqual(['Chat.Poll.Type.Quiz', 'AccDescr.PollSingleAnswer']);
});

it('uses the poll question and full caption even when the poll has an attached document', () => {
  const p = poll();
  const caption = 'Full poll description ' + 'more information '.repeat(12);
  const m = message({
    message: caption,
    media: {_: 'messageMediaPoll', poll: p, results: results(3), attached_media: {
      _: 'messageMediaDocument', pFlags: {}, document: {
        _: 'document', id: '1', access_hash: '0', file_reference: [], date: 1, dc_id: 1, attributes: [], pFlags: {}
      }
    }}
  });
  const snapshot = {poll: p, results: results(3)};
  expect(accessiblePollSummary(m, snapshot)).toEqual([
    'Chat.Poll.Type.Anonymous', 'Question', 'AccDescr.PollSingleAnswer', caption, 'Chat.Poll.MembersVoted:3'
  ]);
  expect(accessiblePollSummary(m, snapshot, true)).toEqual([
    'Question', 'Chat.Poll.Type.Anonymous', 'AccDescr.PollSingleAnswer', caption, 'Chat.Poll.MembersVoted:3'
  ]);
  expect(accessiblePollSummary({...m, message: ''}, snapshot)).not.toContain(caption);
  expect(accessiblePollSummary(m, {...snapshot, poll: {...p, question: {...p.question, text: 'Edited question'}}})).toContain('Edited question');
  const spoiler = {...p, question: {...p.question, text: 'Question secret', entities: [
    {_: 'messageEntitySpoiler' as const, offset: 9, length: 6}
  ]}};
  expect(accessiblePollSummary(m, {...snapshot, poll: spoiler}).join(', ')).toContain('secret');
});

it('does not announce hidden results or unknown totals and reports voted state', () => {
  const hidden = poll({hide_results_until_close: true});
  hidden.chosenIndexes = [0];
  expect(accessiblePollDetails({poll: hidden, results: results(42)}))
  .toEqual(['Chat.Poll.Type.Anonymous', 'AccDescr.PollSingleAnswer', 'AccDescr.PollResultsHidden', 'AccDescr.PollVoted']);
  expect(accessiblePollDetails({poll: poll(), results: results()})).toEqual(['Chat.Poll.Type.Anonymous', 'AccDescr.PollSingleAnswer']);
  expect(accessiblePollDetails({poll: poll({closed: true}), results: results(0)}))
  .toEqual(['Chat.Poll.Type.Closed', 'AccDescr.PollSingleAnswer', 'Chat.Poll.TotalVotesResultEmpty']);
});

it('describes voice note duration, playback and the actual expanded transcription', () => {
  const media: MessageMedia.messageMediaDocument = {
    _: 'messageMediaDocument', pFlags: {voice: true},
    document: {_: 'document', id: '1', access_hash: '0', file_reference: [], date: 1,
      dc_id: 1, pFlags: {}, type: 'voice', attributes: [{_: 'documentAttributeAudio', duration: 62, pFlags: {voice: true}}]}
  };
  const voice = message({media, pFlags: {media_unread: true}});
  expect(accessibleMessageDetails(voice, {transcript: 'Hello'}))
  .toEqual(['AccDescr.MediaDuration:Minutes:1 Seconds:2', 'AccDescr.MediaNotPlayed', 'AccDescr.VoiceTranscript:Hello']);
  expect(accessibleMessageDetails(voice, {mediaUnread: false})).toContain('AccDescr.MediaPlayed');
  expect(accessibleMessageDetails({...voice, media: {...media, pFlags: {voice: true, spoiler: true}}}, {transcript: 'Hidden'}))
  .toContain('AccDescr.VoiceTranscript:Hidden');
});

it('counts grouped photos, videos and files, and does not invent a count for incomplete single-item albums', () => {
  const photo = message({media: {_: 'messageMediaPhoto', pFlags: {}}});
  const video = message({media: {_: 'messageMediaDocument', pFlags: {video: true}, document: {
    _: 'document', id: '2', access_hash: '0', file_reference: [], date: 1, dc_id: 1, attributes: [], pFlags: {}, type: 'video'}}});
  const file = message({media: {_: 'messageMediaDocument', pFlags: {}, document: {
    _: 'document', id: '3', access_hash: '0', file_reference: [], date: 1, dc_id: 1, attributes: [], pFlags: {}}}});
  expect(accessibleAlbumDetails([photo, photo, video, file])).toEqual(['Photos:2', 'Videos:1', 'Files:1']);
  expect(accessibleAlbumDetails([photo])).toEqual([]);
  expect(accessibleMessageDetails(file, {grouped: [file, file, file, file], groupedFileCount: 3})).toEqual(['Files:3']);
});

it('uses exact channel counters and distinguishes scheduled-until-online from the sentinel date', () => {
  expect(accessibleMessageCounters(message({
    views: 1234, forwards: 3, post_author: 'Author',
    replies: {_: 'messageReplies', pFlags: {comments: true}, replies: 9, replies_pts: 1}
  }))).toEqual(['Views:1234', 'Comments:9', 'SharesTooltip:3', 'AccDescr.MessageAuthor:Author']);
  expect(accessibleScheduledDate(message({pFlags: {is_scheduled: true}, date: SEND_WHEN_ONLINE_TIMESTAMP}), '2038'))
  .toBe('MessageScheduledUntilOnline');
  expect(accessibleScheduledDate(message({pFlags: {is_scheduled: true}}), 'Tomorrow')).toBe('Chat.Date.ScheduledFor:Tomorrow');
  expect(accessibleDuration(3600)).toBe('Hours:1');
  expect(accessibleDuration(undefined)).toBe('');
});

it('uses explicit sent and received times, correctly distinguishing pending, failed, scheduled and read messages', () => {
  const incoming = message();
  const outgoing = message({pFlags: {out: true}});
  const date = 'Today at 15:00';
  expect(accessibleMessageTiming(incoming, date, undefined, true)).toEqual(['AccDescrReceivedDate:' + date]);
  expect(accessibleMessageTiming(outgoing, date, 'read', true)).toEqual(['AccDescrSentDate:' + date, 'AccDescr.MessageRead']);
  expect(accessibleMessageTiming(outgoing, date, 'sent', true)).toEqual(['AccDescrSentDate:' + date, 'AccDescr.MessageUnread']);
  expect(accessibleMessageTiming(outgoing, date, 'read', false)).toEqual(['AccDescrSentDate:' + date]);
  expect(accessibleMessageTiming({...outgoing, pFlags: {out: true, post: true}}, date, 'sent', true)).toEqual(['AccDescrSentDate:' + date]);
  expect(accessibleMessageTiming(outgoing, date, 'sending', true)).toEqual(['AccDescr.MessageSending']);
  expect(accessibleMessageTiming(outgoing, date, 'error', true)).toEqual(['AccDescr.MessageSendFailed']);
  expect(accessibleMessageTiming({...outgoing, pFlags: {out: true, is_scheduled: true}}, date, 'sent', true)).toEqual(['Chat.Date.ScheduledFor:' + date]);
  expect(accessibleMessageTiming({...outgoing, date: SEND_WHEN_ONLINE_TIMESTAMP, pFlags: {out: true, is_scheduled: true}}, '', 'read', true)).toEqual(['MessageScheduledUntilOnline']);
  expect(accessibleMessageTiming(incoming, '', undefined, true)).toEqual([]);
});

it('never reads a collapsed, hidden, pending or failed transcription', () => {
  const bubble = document.createElement('div');
  bubble.innerHTML = '<div class="audio-transcribed-text hide">Private text</div>';
  expect(visibleVoiceTranscript(bubble)).toBe('');
  const transcript = bubble.firstElementChild!;
  transcript.classList.remove('hide');
  transcript.setAttribute('aria-busy', 'true');
  expect(visibleVoiceTranscript(bubble)).toBe('');
  transcript.setAttribute('aria-busy', 'false');
  expect(visibleVoiceTranscript(bubble)).toBe('Private text');
  transcript.setAttribute('hidden', '');
  expect(visibleVoiceTranscript(bubble)).toBe('');
});


it('reads a localized forward header once, and falls back to the actual original sender when hidden in Saved Messages', () => {
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.innerHTML = '<div class="name"><span class="bubble-name-forwarded">Forwarded from Alice</span>' +
    '<span class="is-via">via Bot</span><span>12:00</span></div>';
  expect(accessibleForwardPreview(bubble, true, 'Alice')).toBe('Forwarded from Alice');
  bubble.querySelector('.bubble-name-forwarded')!.remove();
  expect(accessibleForwardPreview(bubble, true, 'Alice')).toBe('ForwardedFrom:Alice');
  expect(accessibleForwardPreview(bubble, true, 'Channel', 'Author')).toBe('ForwardedFromAuthor:Channel:Author');
  expect(accessibleForwardPreview(bubble, true)).toBe('ForwardedMessageCount:1');
  expect(accessibleForwardPreview(bubble, false)).toBe('');
});

it('does not describe an open quiz explanation or a styled edit preview as a reply', () => {
  const bubble = document.createElement('div');
  bubble.innerHTML = '<div class="poll-message-content"><div class="reply"><span class="reply-title">Explanation</span>' +
    '<span class="reply-subtitle">The solution</span></div></div><div class="reply"><span class="reply-title">Previous message</span></div>';
  expect(accessibleReplyPreview(bubble)).toEqual({recipient: undefined, originalText: ''});
  const preview = document.createElement('div');
  preview.className = 'reply';
  preview.setAttribute('data-message-a11y-reply', '');
  preview.innerHTML = '<span class="reply-title">Bob</span><span class="reply-subtitle">Original words</span>';
  bubble.append(preview);
  expect(accessibleReplyPreview(bubble)).toEqual({recipient: 'Bob', originalText: 'Original words'});
  preview.querySelector('.reply-subtitle')!.innerHTML = '<span class="spoiler">Hidden</span>';
  expect(accessibleReplyPreview(bubble)).toEqual({recipient: 'Bob', originalText: 'Hidden'});
});

it('includes the visible street address of a venue in the message summary', () => {
  const m = message({media: {
    _: 'messageMediaVenue', geo: {_: 'geoPointEmpty'}, title: 'Station', address: '123 Main Street',
    provider: '', venue_id: '', venue_type: ''
  }});
  expect(accessibleMessageDetails(m)).toContain('123 Main Street');
});

it('uses the displayed poll question and description while retaining vote metadata', () => {
  const m = message({message: 'Original caption'});
  const snapshot = {poll: poll({public_voters: true}), results: results(2)};
  expect(accessiblePollSummary(m, snapshot, true, {question: 'Translated question', caption: 'Translated caption'})).toEqual([
    'Translated question', 'Chat.Poll.Type.Public', 'AccDescr.PollSingleAnswer', 'Translated caption', 'Chat.Poll.MembersVoted:2'
  ]);
  expect(accessiblePollSummary(m, snapshot, false, {question: 'Translated question'})).toEqual([
    'Chat.Poll.Type.Public', 'Translated question', 'AccDescr.PollSingleAnswer', 'Original caption', 'Chat.Poll.MembersVoted:2'
  ]);
});
