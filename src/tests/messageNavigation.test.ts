// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, expect, it, vi} from 'vitest';
import {attachMessageNavigation, documentMessageSummary, documentTransferState, groupedDocumentCount, updateDocumentAccessibleName, messageNavigationStops, messageReactionCounts, messageReactionSummary, setMessageHeading, updateUnreadMessageHeading, usesFocusedHistoryReads} from '@components/chat/messageNavigation';

vi.mock('@lib/langPack', () => ({
  default: {format: (key: string, _plain: boolean, args?: string[]) => key === 'ReactionsTooltip' ? 'Reactions: ' + args?.[0] : key},
  i18n: (key: string) => Object.assign(document.createElement('span'), {textContent: key})
}));

function setup(mobile = false, withDates = false) {
  const history = document.createElement('div');
  const make = (mid: number) => {
    const article = document.createElement('div');
    article.className = 'bubble';
    article.dataset.mid = String(mid);
    article.dataset.peerId = '1';
    article.setAttribute('role', 'article');
    const download = document.createElement('button');
    download.textContent = 'Download';
    const poll = document.createElement('div');
    poll.setAttribute('role', 'radio');
    poll.tabIndex = 0;
    const radio2 = document.createElement('div');
    radio2.setAttribute('role', 'radio');
    radio2.tabIndex = -1;
    article.append(download, poll, radio2);
    article.scrollIntoView = vi.fn();
    return {article, download, poll, radio2};
  };
  const first = make(1);
  const second = make(2);
  const makeDate = (text: string, fake = false) => {
    const date = document.createElement('div');
    date.className = 'bubble is-date' + (fake ? ' is-fake' : '');
    date.setAttribute('role', 'heading');
    date.setAttribute('aria-level', '3');
    date.textContent = text;
    date.scrollIntoView = vi.fn();
    return date;
  };
  const date1 = makeDate('Yesterday');
  const date2 = makeDate('Today');
  const fakeDate = makeDate('Today', true);
  if(withDates) history.append(date1, first.article, date2, fakeDate, second.article);
  else history.append(first.article, second.article);
  document.body.append(history);
  updateUnreadMessageHeading(second.article, true);
  const unread = second.article.querySelector<HTMLElement>('.message-a11y-unread')!;
  unread.scrollIntoView = vi.fn();
  const load = vi.fn();
  const read = vi.fn();
  const detach = attachMessageNavigation(history, mobile, load, read);
  return {history, first, second, unread, load, detach, make, read, date1, date2, fakeDate};
}

const press = (target: HTMLElement, key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...init});
  target.dispatchEvent(event);
  return event.defaultPrevented;
};
afterEach(() => document.body.replaceChildren());

it('walks whole messages and the unread heading, preserving independent poll/download controls', () => {
  const {first, second, unread, detach} = setup();
  first.article.focus();
  expect(first.article.tabIndex).toBe(0);
  expect(first.download.tabIndex).toBe(0);
  expect(first.poll.tabIndex).toBe(0);
  expect(first.radio2.tabIndex).toBe(-1);
  expect(second.article.tabIndex).toBe(-1);
  expect(second.download.tabIndex).toBe(-1);
  expect(press(first.article, 'ArrowDown')).toBe(true);
  expect(document.activeElement).toBe(unread);
  expect(unread.getAttribute('aria-level')).toBe('3');
  expect(press(unread, 'ArrowDown')).toBe(true);
  expect(document.activeElement).toBe(second.article);
  expect(second.download.tabIndex).toBe(0);
  expect(second.poll.tabIndex).toBe(0);
  expect(second.radio2.tabIndex).toBe(-1);
  expect(press(second.poll, 'ArrowDown')).toBe(false);
  expect(press(second.article, 'ArrowUp', {shiftKey: true})).toBe(false);
  expect(press(second.article, 'ArrowUp')).toBe(true);
  expect(document.activeElement).toBe(unread);
  detach();
});

it('requests older history at a boundary and focuses its arrival only while the opener is focused', async() => {
  const {first, history, load, make, detach} = setup();
  first.article.focus();
  expect(press(first.article, 'ArrowUp')).toBe(true);
  expect(load).toHaveBeenCalledWith(true);
  const older = make(0);
  history.prepend(older.article);
  await Promise.resolve();
  expect(document.activeElement).toBe(older.article);
  detach();
});

it('enters newly prepended older messages from the first date heading, latest older message first', async() => {
  const {first, history, date1, load, make, detach} = setup(false, true);
  date1.focus();
  expect(press(date1, 'ArrowUp')).toBe(true);
  expect(load).toHaveBeenCalledExactlyOnceWith(true);
  const oldest = make(-1);
  const newer = make(0);
  first.article.before(oldest.article, newer.article);
  await Promise.resolve();
  expect(document.activeElement).toBe(newer.article);
  expect(press(newer.article, 'ArrowUp')).toBe(true);
  expect(document.activeElement).toBe(oldest.article);
  expect(load).toHaveBeenCalledTimes(1);
  detach();
});

it('preserves cross-day pagination when new history precedes the focused date', async() => {
  const {history, date1, load, make, detach} = setup(false, true);
  date1.focus();
  press(date1, 'ArrowUp');
  const olderDate = date1.cloneNode(true) as HTMLElement;
  olderDate.textContent = 'Earlier';
  olderDate.scrollIntoView = vi.fn();
  const earlier = make(0);
  history.prepend(olderDate, earlier.article);
  await Promise.resolve();
  expect(document.activeElement).toBe(earlier.article);
  expect(load).toHaveBeenCalledTimes(1);
  detach();
});

it('does not move from the date on unrelated arrivals or a remount of the existing first message', async() => {
  const {first, history, date1, load, make, detach} = setup(false, true);
  date1.focus();
  press(date1, 'ArrowUp');
  const replacement = make(1);
  first.article.replaceWith(replacement.article);
  history.append(make(3).article);
  await Promise.resolve();
  expect(document.activeElement).toBe(date1);
  const older = make(0);
  replacement.article.before(older.article);
  await Promise.resolve();
  expect(document.activeElement).toBe(older.article);
  expect(load).toHaveBeenCalledTimes(1);
  detach();
});

it('does not steal focus if the reader leaves the date before older history arrives', async() => {
  const {first, second, date1, load, make, detach} = setup(false, true);
  date1.focus();
  press(date1, 'ArrowUp');
  second.article.focus();
  first.article.before(make(0).article);
  await Promise.resolve();
  expect(document.activeElement).toBe(second.article);
  expect(load).toHaveBeenCalledTimes(1);
  detach();
});

it('keeps mobile messages and independent controls accessible', () => {
  const {history, first, second, unread, detach} = setup(true);
  expect(messageNavigationStops(history)).toEqual([first.article, unread, second.article]);
  expect(first.article.tabIndex).toBe(0);
  expect(second.article.tabIndex).toBe(0);
  expect(first.download.tabIndex).toBe(0);
  expect(second.poll.tabIndex).toBe(0);
  detach();
});

it('keeps the sender heading distinct from the message summary', () => {
  const {first, detach} = setup();
  setMessageHeading(first.article, 'Alice', 'Alice, reply to Bob, new text, original message: old text');
  setMessageHeading(first.article, 'Alice', 'Alice, updated text');
  expect(first.article.querySelectorAll('[role="heading"][aria-level="4"]')).toHaveLength(1);
  expect(first.article.getAttribute('aria-label')).toBe('Alice, updated text');
  expect(first.article.querySelector('[role="heading"]')?.textContent).toBe('Alice');
  detach();
});


it('navigates both date headings and unread separator; only actual message focus counts', () => {
  const {first, second, unread, history, date1, date2, fakeDate, read, detach} = setup(false, true);
  expect(messageNavigationStops(history)).toEqual([date1, first.article, date2, unread, second.article]);
  expect(read).not.toHaveBeenCalled();
  first.article.focus();
  expect(read).toHaveBeenLastCalledWith(first.article);
  expect(press(first.article, 'ArrowDown')).toBe(true);
  expect(document.activeElement).toBe(date2);
  expect(press(date2, 'ArrowDown')).toBe(true);
  expect(document.activeElement).toBe(unread);
  expect(read).toHaveBeenCalledTimes(1);
  expect(press(unread, 'ArrowDown')).toBe(true);
  expect(document.activeElement).toBe(second.article);
  expect(read).toHaveBeenLastCalledWith(second.article);
  expect(fakeDate.tabIndex).toBe(-1);
  detach();
});

it('Home and End move to rendered boundaries without stealing keys from message controls', () => {
  const {history, first, second, date1, load, read, detach} = setup(false, true);
  history.tabIndex = 0;
  history.focus();
  expect(press(history, 'Home')).toBe(true);
  expect(document.activeElement).toBe(date1);
  expect(read).not.toHaveBeenCalled();
  expect(press(date1, 'Home')).toBe(true);
  expect(load).toHaveBeenCalledWith(true);
  expect(press(date1, 'End')).toBe(true);
  expect(document.activeElement).toBe(second.article);
  expect(read).toHaveBeenLastCalledWith(second.article);
  second.poll.focus();
  expect(press(second.poll, 'Home')).toBe(false);
  expect(press(second.poll, 'End')).toBe(false);
  expect(press(first.article, 'Home', {ctrlKey: true})).toBe(false);
  detach();
});

it('uses focus read tracking only for desktop accessibility mode, preserving mobile touch fallback', () => {
  expect(usesFocusedHistoryReads(true, false)).toBe(true);
  expect(usesFocusedHistoryReads(false, false)).toBe(false);
  expect(usesFocusedHistoryReads(true, true)).toBe(false);
});


it('reads actual reaction counts, without adding independent arrow stops or synthetic paid reactions', () => {
  const {history, first, second, unread, detach} = setup();
  let counts: ReturnType<typeof messageReactionCounts> = [
    {_: 'reactionCount', reaction: {_: 'reactionEmoji', emoticon: '👍'}, count: 3},
    {_: 'reactionCount', reaction: {_: 'reactionEmoji', emoticon: '❤️'}, count: 1}
  ];
  const row = Object.assign(document.createElement('reactions-element'), {
    getContext: () => ({reactions: {results: counts}})
  });
  first.article.append(row);
  expect(messageReactionSummary(messageReactionCounts(first.article))).toBe('Reactions: 👍 3, ❤️ 1');
  expect(messageNavigationStops(history)).toEqual([first.article, unread, second.article]);
  expect(row.tabIndex).toBe(-1);
  counts = [{_: 'reactionCount', reaction: {_: 'reactionEmoji', emoticon: '👍'}, count: 4}];
  expect(messageReactionSummary(messageReactionCounts(first.article))).toBe('Reactions: 👍 4');
  row.remove();
  expect(messageReactionSummary(messageReactionCounts(first.article))).toBe('');
  detach();
});

it('announces custom emoji and paid-star alternatives, excluding zero-count offers', () => {
  const counts: ReturnType<typeof messageReactionCounts> = [
    {_: 'reactionCount', reaction: {_: 'reactionPaid'}, count: 0},
    {_: 'reactionCount', reaction: {_: 'reactionCustomEmoji', document_id: '12' as DocId}, count: 2},
    {_: 'reactionCount', reaction: {_: 'reactionPaid'}, count: 7}
  ];
  expect(messageReactionSummary(counts)).toBe('Reactions: AccDescr.CustomEmojiReaction 2, StarsReactionTitle 7');
  expect(messageReactionSummary(counts, () => '🎉')).toBe('Reactions: 🎉 2, StarsReactionTitle 7');
  expect(messageReactionSummary([counts[0]])).toBe('');
});


it('does not read the hidden duplicate file-size placeholder', () => {
  const doc = document.createElement('div');
  doc.className = 'document';
  doc.innerHTML = '<div class="document-name">nvda_2025.3.4.exe</div><div class="document-size">48.7 MB<span style="visibility:hidden"> / 48.7 MB</span></div>';
  doc.dataset.a11yFileSize = '48.7 MB';
  doc.dataset.a11yFileState = documentTransferState({cached: false, cacheable: false, complete: false, uploading: false});
  expect(documentMessageSummary(doc)).toBe('nvda_2025.3.4.exe, 48.7 MB, AccDescr.FileNotCached');
  doc.dataset.a11yFileState = documentTransferState({cached: false, cacheable: false, complete: true, uploading: false});
  expect(documentMessageSummary(doc)).toBe('nvda_2025.3.4.exe, 48.7 MB, AccDescr.FileTransferCompleted');
});

it('distinguishes cached files, unstarted downloads, completed transfers and uploads', () => {
  const idle = {cached: false, cacheable: true, complete: false, uploading: false};
  expect(documentTransferState(idle)).toBe('AccDescr.FileNotDownloaded');
  expect(documentTransferState({...idle, cached: true})).toBe('AccDescr.FileDownloaded');
  expect(documentTransferState({...idle, cached: true, complete: true})).toBe('AccDescr.FileDownloaded');
  expect(documentTransferState({...idle, complete: true})).toBe('AccDescr.FileTransferCompleted');
  expect(documentTransferState({...idle, uploading: true})).toBe('AccDescr.FileUploading');
});


it('restores a poll’s current intended answer and footer tab stops after a live vote or retraction on an inactive row', async() => {
  const {first, second, detach} = setup();
  const footer = document.createElement('button');
  second.article.append(footer);
  const setIntended = (control: HTMLElement, value: number) => {
    control.setAttribute('data-message-a11y-tabindex', String(value));
    control.tabIndex = value;
  };
  first.article.focus();
  setIntended(second.poll, -1);
  setIntended(second.radio2, -1);
  setIntended(footer, -1);
  await Promise.resolve();
  expect(second.poll.tabIndex).toBe(-1);
  // Another tab retracts the vote; the current intended radio differs from the old snapshot.
  setIntended(second.radio2, 0);
  setIntended(footer, 0);
  await Promise.resolve();
  expect(second.radio2.tabIndex).toBe(-1);
  expect(footer.tabIndex).toBe(-1);
  second.article.focus();
  expect(second.poll.tabIndex).toBe(-1);
  expect(second.radio2.tabIndex).toBe(0);
  expect(footer.tabIndex).toBe(0);
  first.article.focus();
  // A new vote returns the row to read-only, even though its DOM was already gated to -1.
  setIntended(second.radio2, -1);
  setIntended(footer, -1);
  await Promise.resolve();
  second.article.focus();
  expect(second.radio2.tabIndex).toBe(-1);
  expect(footer.tabIndex).toBe(-1);
  detach();
});


it('represents a group of three documents as one history stop with three separately labelled file buttons', async() => {
  const {history, first, second, detach} = setup();
  first.article.replaceChildren();
  first.article.classList.add('is-multiple-documents');
  const captions = new Map<string, string>();
  const docs = Array.from({length: 3}, (_, i) => {
    const container = document.createElement('div');
    container.className = 'document-container grouped-item';
    container.dataset.mid = String(i + 10);
    const wrapper = document.createElement('div');
    wrapper.className = 'document-wrapper';
    const doc = document.createElement('div');
    doc.className = 'document';
    doc.dataset.a11yFileAction = 'Download file item' + i + '.zip';
    doc.dataset.a11yFileSize = String(i + 1) + ' MB';
    doc.dataset.a11yFileState = 'Not downloaded';
    doc.innerHTML = '<button class="document-ico"></button>';
    captions.set(container.dataset.mid, 'Caption ' + i);
    wrapper.append(doc);
    container.append(wrapper);
    first.article.append(container);
    return doc;
  });
  expect(groupedDocumentCount(first.article, captions)).toBe(3);
  expect(messageNavigationStops(history).filter(el => first.article.contains(el) || el === first.article)).toEqual([first.article]);
  first.article.focus();
  const buttons = docs.map(doc => doc.querySelector<HTMLButtonElement>('button')!);
  expect(buttons.map(button => button.tabIndex)).toEqual([0, 0, 0]);
  expect(buttons[1].getAttribute('aria-label')).toBe('Download file item1.zip, Caption 1, 2 MB, Not downloaded');
  docs[1].dataset.a11yFileState = 'Downloaded';
  updateDocumentAccessibleName(docs[1]);
  expect(buttons[1].getAttribute('aria-label')).toBe('Download file item1.zip, Caption 1, 2 MB, Downloaded');
  captions.set('11', 'Edited caption');
  expect(groupedDocumentCount(first.article, captions)).toBe(3);
  expect(buttons[1].getAttribute('aria-label')).toBe('Download file item1.zip, Edited caption, 2 MB, Downloaded');
  second.article.focus();
  expect(buttons.map(button => button.tabIndex)).toEqual([-1, -1, -1]);
  first.article.focus();
  expect(buttons.map(button => button.tabIndex)).toEqual([0, 0, 0]);
  // A quoted file or a voice-note album must not change the document count.
  const quote = document.createElement('div');
  quote.className = 'reply';
  quote.innerHTML = '<div class="document-container grouped-item"><div class="document-wrapper"><div class="document"></div></div></div>';
  first.article.append(quote);
  expect(groupedDocumentCount(first.article, captions)).toBe(3);
  docs[0].className = 'audio';
  expect(groupedDocumentCount(first.article, captions)).toBe(0);
  detach();
});
