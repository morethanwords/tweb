import isImeKeyEvent from '@helpers/dom/isImeKeyEvent';
import {openMobileMessageMenu} from '@components/chat/mobileMessageActions';
import I18n, {i18n} from '@lib/langPack';
import type {ReactionCount} from '@layer';
import type ReactionsElement from '@components/chat/reactions';
import type {AccessibleDeliveryState} from '@components/chat/messageAccessibilityDetails';

const articleSelector = '.bubble[role="article"][data-mid]:not(.is-date):not(.is-sponsored)';
const unreadSelector = '.message-a11y-unread';
const dateSelector = '.bubble.is-date:not(.is-fake)[role="heading"]';
const stopSelector = [articleSelector, unreadSelector, dateSelector].join(',');

/** Mobile browsers may request a desktop user agent (notably iPad and
 * Android desktop-site mode). A touch-only coarse primary pointer also
 * needs the mobile message structure; a narrow desktop or touch laptop
 * with a fine/hovering primary pointer keeps its keyboard navigation. */
export const usesMobileMessageAccessibility = (knownMobile: boolean, touchPoints: number, touchOnly: boolean) =>
  knownMobile || (touchPoints > 0 && touchOnly);

/** Touch screen reader gestures do not reliably dispatch DOM focus on mobile. */
export const usesFocusedHistoryReads = (a11y: boolean, mobile: boolean) => a11y && !mobile;

export function messageNavigationStops(history: HTMLElement): HTMLElement[] {
  return Array.from(history.querySelectorAll<HTMLElement>(articleSelector + ',' + dateSelector)).flatMap((element) => {
    if(element.closest('[hidden], [inert], [aria-hidden="true"]')) return [];
    if(element.matches(dateSelector)) return [element];
    const unread = element.querySelector<HTMLElement>(':scope > ' + unreadSelector);
    return unread && !unread.closest('[hidden], [inert], [aria-hidden="true"]') ? [unread, element] : [element];
  });
}

export function updateUnreadMessageHeading(article: HTMLElement, unread: boolean) {
  const previous = article.querySelector<HTMLElement>(':scope > ' + unreadSelector);
  if(!unread) {
    previous?.remove();
    return;
  }
  if(previous) return;
  const heading = i18n('UnreadMessages');
  heading.classList.add('message-a11y-unread');
  heading.setAttribute('role', 'heading');
  heading.setAttribute('aria-level', '3');
  heading.tabIndex = -1;
  article.prepend(heading);
}

// Keep the existing message bubble as the full-size, labelled focus target
// on both desktop and mobile. No synthetic focus controls or hidden subtrees.
export function setMessageHeading(article: HTMLElement, title: string, summary: string) {
  let heading = article.querySelector<HTMLElement>(':scope > .message-a11y-heading');
  if(!heading) {
    heading = document.createElement('span');
    heading.classList.add('sr-only', 'message-a11y-heading');
    heading.setAttribute('role', 'heading');
    heading.setAttribute('aria-level', '4');
    article.append(heading);
  }
  if(heading.textContent !== title) heading.textContent = title;
  if(article.getAttribute('aria-label') !== summary) article.setAttribute('aria-label', summary);
}

/** Read the mounted message's authoritative reaction results, not visual counters,
 * avatar stacks, or synthetic zero-count paid-reaction buttons. The row owns
 * the correct message context even for grouped media and live updates. */
export function messageReactionCounts(article: HTMLElement): ReactionCount[] {
  const row = Array.from(article.querySelectorAll<ReactionsElement>('reactions-element')).find((element) =>
    element.closest('.bubble') === article && !element.closest('.reply') && element.getContext?.());
  return row?.getContext()?.reactions?.results || [];
}

export function messageReactionSummary(counts: ReactionCount[], customEmojiName: (id: DocId) => string | undefined = () => undefined) {
  const parts = counts.filter(({count}) => count > 0).map(({reaction, count}) => {
    const name = reaction._ === 'reactionEmoji' ? reaction.emoticon :
      reaction._ === 'reactionPaid' ? I18n.format('StarsReactionTitle', true) :
      reaction._ === 'reactionCustomEmoji' ?
        customEmojiName(reaction.document_id) || I18n.format('AccDescr.CustomEmojiReaction', true) : '';
    return name ? name + ' ' + count : '';
  }).filter(Boolean);
  return parts.length ? I18n.format('ReactionsTooltip', true, [parts.join(', ')]) : '';
}

export const DOCUMENT_A11Y_STATE_EVENT = 'document-a11y-state-change';

/** A file saved via the browser may not be retained in Web K's local cache.
 * Completion is based on the transfer promise, not the rounded displayed bytes. */
export function documentTransferState({cached, cacheable, complete, uploading}: {
  cached: boolean, cacheable: boolean, complete: boolean, uploading: boolean
}) {
  return I18n.format(complete ? (cached ? 'AccDescr.FileDownloaded' : 'AccDescr.FileTransferCompleted') :
    uploading ? 'AccDescr.FileUploading' :
    cached ? 'AccDescr.FileDownloaded' :
    cacheable ? 'AccDescr.FileNotDownloaded' : 'AccDescr.FileNotCached', true);
}

export function documentMessageSummary(doc: HTMLElement) {
  return [
    doc.querySelector('.document-name')?.textContent?.trim(),
    doc.dataset.a11yFileSize,
    doc.dataset.a11yFileState
  ].filter(Boolean).join(', ');
}

/** Keep the action and per-item caption distinct from the live transfer state. */
export function updateDocumentAccessibleName(doc: HTMLElement, caption?: string) {
  if(caption !== undefined) doc.dataset.a11yFileCaption = caption;
  const action = doc.dataset.a11yFileAction;
  const icon = doc.querySelector<HTMLElement>('.document-ico');
  if(!action || !icon) return;
  const name = [action, doc.dataset.a11yFileCaption, doc.dataset.a11yFileSize, doc.dataset.a11yFileState].filter(Boolean).join(', ');
  if(icon.getAttribute('aria-label') !== name) icon.setAttribute('aria-label', name);
}

/** Document albums are a single history stop, with each actual file button
 * independently tabbable. Count the rendered rows, not nested reply media or
 * an album's entire server-side list when only part of it is shown. */
export function groupedDocumentRows(bubble: HTMLElement) {
  if(!bubble.classList.contains('is-multiple-documents')) return [];
  return Array.from(bubble.querySelectorAll<HTMLElement>('.document-container.grouped-item'))
  .filter(row => row.closest('.bubble') === bubble && !row.closest('.reply'));
}

export function groupedDocumentCount(bubble: HTMLElement, captions: ReadonlyMap<string, string> = new Map()) {
  const rows = groupedDocumentRows(bubble);
  if(rows.length < 2) return 0;
  const docs = rows.map(row => row.querySelector<HTMLElement>(':scope > .document-wrapper > .document'));
  // Keep labels up to date for the file rows, even when the album also has audio.
  docs.forEach((doc, index) => {
    if(!doc) return;
    const caption = captions.get(rows[index].dataset.mid || '');
    updateDocumentAccessibleName(doc, caption);
  });
  // Audio/voice albums have their own summary path.
  return docs.every(Boolean) ? docs.length : 0;
}

// The first message after a date may be remounted during history paging.
// Match its message identity, not its DOM node or a mutable text label.
function messageStopIdentity(stop: HTMLElement) {
  if(!stop.matches(articleSelector)) return;
  return JSON.stringify([stop.dataset.peerId, stop.dataset.mid]);
}

function firstMessageAfterDate(stops: HTMLElement[], date: HTMLElement) {
  for(let i = stops.indexOf(date) + 1; i < stops.length; i++) {
    if(stops[i].matches(dateSelector)) break;
    const identity = messageStopIdentity(stops[i]);
    if(identity) return identity;
  }
}

function focusStop(stop: HTMLElement) {
  stop.focus({preventScroll: true});
  stop.scrollIntoView({block: 'nearest', inline: 'nearest'});
}

/** Own unmodified navigation keys only on history, message or delimiter focus. */
export function attachMessageNavigation(history: HTMLElement, mobile: boolean, loadMore: (up: boolean) => void, onMessageFocus: (article: HTMLElement) => void = () => {}) {
  let selected: HTMLElement | undefined;
  let focusedArticle: HTMLElement | undefined;
  let pending: {from: HTMLElement, direction: number, requested: number, firstMessage?: string} | undefined;
  const originalTabs = new WeakMap<HTMLElement, string | null>();
  const intendedTabAttribute = 'data-message-a11y-tabindex';
  const controls = (article: HTMLElement) => Array.from(article.querySelectorAll<HTMLElement>(
    'button, a[href], input, select, textarea, [tabindex], [' + intendedTabAttribute + ']'
  )).filter((el) => !el.matches(unreadSelector) && el.closest(articleSelector) === article);

  const sync = () => {
    const stops = messageNavigationStops(history);
    const articles = Array.from(history.querySelectorAll<HTMLElement>(articleSelector)).filter((article) => !article.closest('[hidden], [inert], [aria-hidden="true"]'));
    if(focusedArticle && (!focusedArticle.isConnected || !selected?.isConnected) && history.ownerDocument.activeElement === history.ownerDocument.body) {
      const old = focusedArticle;
      focusedArticle = undefined;
      const replacement = articles.find((article) => article.dataset.mid === old.dataset.mid && article.dataset.peerId === old.dataset.peerId);
      if(replacement) {
        selected = replacement;
        focusStop(selected);
      }
    }
    if(!selected || !stops.includes(selected)) {
      const unread = stops.find((el) => el.matches(unreadSelector));
      const last = articles[articles.length - 1];
      selected = unread || last || stops[stops.length - 1];
    }
    for(const stop of stops) {
      if(stop.matches(articleSelector)) continue;
      const tabIndex = mobile || stop === selected ? 0 : -1;
      if(stop.getAttribute('tabindex') !== String(tabIndex)) stop.tabIndex = tabIndex;
    }
    for(const article of articles) {
      const active = mobile || article === selected;
      if(article.getAttribute('tabindex') !== String(active ? 0 : -1)) article.tabIndex = active ? 0 : -1;
      // Preserve native poll roving tabindex and other controls' original semantics.
      if(mobile) continue;
      for(const control of controls(article)) {
        // Polls have a reactive intended tab stop. A vote can change it while
        // this row is gated, even from -1 to -1 (indistinguishable on the DOM).
        // Read it from the renderer rather than restoring a stale snapshot.
        const intended = control.getAttribute(intendedTabAttribute);
        if(intended !== null) {
          originalTabs.delete(control);
          const tabIndex = active ? intended : '-1';
          if(control.getAttribute('tabindex') !== tabIndex) control.setAttribute('tabindex', tabIndex);
        } else if(!active) {
          if(!originalTabs.has(control) || control.tabIndex !== -1) originalTabs.set(control, control.getAttribute('tabindex'));
          if(control.tabIndex !== -1) control.tabIndex = -1;
        } else if(originalTabs.has(control)) {
          const original = originalTabs.get(control);
          if(original === null) control.removeAttribute('tabindex');
          else if(control.getAttribute('tabindex') !== original) control.setAttribute('tabindex', original!);
          originalTabs.delete(control);
        }
      }
    }
    if(pending) {
      const {from, direction, firstMessage} = pending;
      const fromIndex = stops.indexOf(from);
      if(fromIndex < 0 || !from.isConnected || history.ownerDocument.activeElement !== from || Date.now() - pending.requested > 5000) {
        pending = undefined;
      } else {
        let next = stops[fromIndex + direction];
        // Prepending within the existing first day places older messages
        // *after* its heading. Prefer the last newly revealed message before
        // the original first message, rather than loading another page.
        if(direction < 0 && firstMessage) {
          const anchorIndex = stops.findIndex((stop, i) => i > fromIndex && messageStopIdentity(stop) === firstMessage);
          if(anchorIndex > fromIndex + 1) {
            const between = stops.slice(fromIndex + 1, anchorIndex);
            if(!between.some(stop => stop.matches(dateSelector))) {
              const older = between.reverse().find(stop => messageStopIdentity(stop));
              if(older) next = older;
            }
          }
        }
        if(next && next !== from) {
          pending = undefined;
          focusStop(next);
        }
      }
    }
  };

  const focus = (event: FocusEvent) => {
    const target = event.target as HTMLElement;
    const delimiter = target.closest<HTMLElement>(dateSelector + ',' + unreadSelector);
    const article = target.closest<HTMLElement>(articleSelector);
    if(delimiter && history.contains(delimiter)) {
      selected = delimiter;
      focusedArticle = undefined;
      sync();
    } else if(article && history.contains(article)) {
      selected = article;
      focusedArticle = target === article ? article : undefined;
      sync();
      onMessageFocus(article);
    }
    if(pending && pending.from !== target) pending = undefined;
  };

  const keydown = (event: KeyboardEvent) => {
    if(event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      isImeKeyEvent(event)) return;
    const target = event.target as HTMLElement;
    if(mobile && target.matches(articleSelector) && ['Enter', ' '].includes(event.key) &&
      !event.repeat && !target.closest('.bubbles.is-selecting') && history.ownerDocument.getSelection()?.isCollapsed !== false) {
      if(openMobileMessageMenu(target)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }
    if(!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    if(target !== history && !target.matches(stopSelector)) return;
    if(history.ownerDocument.getSelection()?.isCollapsed === false) return;
    event.preventDefault();
    event.stopPropagation();
    const stops = messageNavigationStops(history);
    const direction = event.key === 'ArrowUp' || event.key === 'Home' ? -1 : 1;
    if(!stops.length) return;
    if(event.key === 'Home' || event.key === 'End') {
      const boundary = stops[direction < 0 ? 0 : stops.length - 1];
      if(boundary !== target) {
        pending = undefined;
        focusStop(boundary);
        return;
      }
      // Repeated Home/End at a rendered boundary requests the adjacent page,
      // rather than loading an unbounded history just to find its end.
    } else if(target === history) {
      pending = undefined;
      focusStop(selected && stops.includes(selected) ? selected : stops[direction < 0 ? stops.length - 1 : 0]);
      return;
    }
    const index = stops.indexOf(target);
    if(index < 0) return;
    const next = stops[index + direction];
    if(next) {
      pending = undefined;
      focusStop(next);
    } else if(!pending || pending.from !== target || pending.direction !== direction || Date.now() - pending.requested > 750) {
      pending = {
        from: target,
        direction,
        requested: Date.now(),
        firstMessage: direction < 0 && target.matches(dateSelector) ? firstMessageAfterDate(stops, target) : undefined
      };
      loadMore(direction < 0);
    }
  };

  const leave = (event: FocusEvent) => {
    if(event.relatedTarget && !history.contains(event.relatedTarget as Node)) {
      focusedArticle = undefined;
      pending = undefined;
    }
  };
  history.addEventListener('focusout', leave);
  history.addEventListener('focusin', focus);
  history.addEventListener('keydown', keydown, true);
  // History pages, edits, and polls are mounted asynchronously. Never move focus
  // on arrival except for an explicit arrow at a pagination boundary.
  const observer = new MutationObserver(sync);
  observer.observe(history, {childList: true, subtree: true, attributes: !mobile,
    ...(mobile ? {} : {attributeFilter: ['tabindex', intendedTabAttribute]})});
  sync();
  return () => {
    observer.disconnect();
    for(const article of Array.from(history.querySelectorAll<HTMLElement>(articleSelector))) {
      if(!mobile) for(const control of controls(article)) {
        const intended = control.getAttribute(intendedTabAttribute);
        if(intended !== null) control.setAttribute('tabindex', intended);
        else if(originalTabs.has(control)) {
          const original = originalTabs.get(control);
          if(original === null) control.removeAttribute('tabindex');
          else control.setAttribute('tabindex', original!);
        }
      }
    }
    history.removeEventListener('focusout', leave);
    history.removeEventListener('focusin', focus);
    history.removeEventListener('keydown', keydown, true);
  };
}

export function messageDeliveryState(article: HTMLElement): AccessibleDeliveryState {
  return article.classList.contains('is-sending') ? 'sending' :
    article.classList.contains('is-error') ? 'error' :
    article.classList.contains('is-read') ? 'read' :
    article.classList.contains('is-sent') ? 'sent' : undefined;
}
