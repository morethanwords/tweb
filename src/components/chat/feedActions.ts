/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {Chat as MTChat, Message} from '@layer';
import type {NewsFeedEvent} from '@appManagers/appNewsManager';
import type {FeedMediaKind} from '@components/chat/feedMediaKind';
import type {ChatNewsVisit} from '@lib/appImManager';
import type Chat from '@components/chat/chat';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import {ChatType} from '@components/chat/chatType';
import getBubbleFullMid from '@components/chat/getBubbleFullMid';
import {getFeedLinkAction} from '@components/news/linkTarget';
import {isNewsChannel} from '@components/news/membership';
import {isSameMessage, makeFullMid} from '@appManagers/utils/messages/fullMid';
import isChannelPostDiscussion from '@appManagers/utils/messages/isChannelPostDiscussion';
import {CLICK_EVENT_NAME, isKeyboardClick} from '@helpers/dom/clickEvent';
import {isCutByFoldedQuote} from '@helpers/dom/onQuoteClick';
import {isUnderHiddenSpoiler} from '@helpers/dom/linkPress';
import {getAnchorCallbackName, getHandlingAnchor, isMaskedLink, MASKED_LINK_OPENED_EVENT} from '@helpers/addAnchorListener';
import {getFragmentOfHref} from '@lib/richTextProcessor/isFragmentHref';
import {MUSIC_LISTEN_PAUSE_LIMIT} from '@helpers/musicListenTracker';
import Modes from '@config/modes';

/** How long an open lasts: while its screen is away (a viewer, a link), while it plays, or not at all (a file). */
export type FeedOpenTiming = 'away' | 'played' | 'none';

/** What plays: told apart by its media element, as one post may hold several tracks. */
export type FeedPlayedTrack = {media: HTMLMediaElement};

/** Where the bubbles of a chat tell what was opened in them: the chat's own posts, or News'. `played` is what plays. */
export type ChatFeedSink = {
  openMedia: (message: Message.message, kind: FeedMediaKind, timing: FeedOpenTiming, played?: FeedPlayedTrack) => void,
  /** The viewer of the message's media leads to its chat. */
  openChat?: (message: Message.message) => void
};

type FeedSurface = 'channel' | 'discussion' | 'chat' | 'bot' | 'group';

// As on iOS: what an open did not lead away from in this long was opened in place, and is not timed.
const AWAY_WAIT = 2000;
// A press may first download what it plays.
const PLAY_PRESS_WAIT = 30e3;

type PlayingDetails = ReturnType<typeof appMediaPlaybackController['getPlayingDetails']>;

// The last press on a play control anywhere: only its own play is an open, once, within `PLAY_PRESS_WAIT`, and a
// later press supersedes it. It goes when its time is up: nothing of a chat left is held on to.
type PlayPress = {owner: unknown, media?: HTMLMediaElement, peerId: PeerId, mid: number, wasLive: boolean};
let playPress: PlayPress | undefined;
let playPressExpiry: number | undefined;
const isPressedTrack = (press: PlayPress, details: PlayingDetails) => !!details && isSameMessage(press, details.message) &&
  (!press.media || press.media === details.media);

/** A press on `element`, a voice message's or a track's row or a round, in `owner`'s bubbles. */
export function notePlayPress(owner: unknown, element: HTMLElement & {audio?: HTMLMediaElement}) {
  const {peerId, mid} = element.dataset;
  if(!peerId || !mid) return;
  const press: PlayPress = {owner, media: element.audio, peerId: peerId.toPeerId(), mid: +mid, wasLive: false};
  // A press on the track playing or paused goes on with it: no new open (tdesktop).
  press.wasLive = isPressedTrack(press, appMediaPlaybackController.getPlayingDetails());
  playPress = press;
  clearTimeout(playPressExpiry);
  playPressExpiry = window.setTimeout(() => {
    playPress = undefined;
  }, PLAY_PRESS_WAIT);
}

/** Whether `details` is the play `owner`'s last press asked for, and a new one: it is taken. */
export function takePlayPress(owner: unknown, details: PlayingDetails) {
  const press = playPress;
  if(!press || press.owner !== owner || !isPressedTrack(press, details)) return false;
  playPress = undefined;
  clearTimeout(playPressExpiry);
  return !press.wasLive;
}

/** A press on a reply. An expired story's row is drawn as one too, but only its author's name is pressed there. */
export function isReplyPress(target: HTMLElement) {
  return !!target.closest('.reply') && !target.closest('.expired-story-message');
}

/** A press on a name in a bubble, or on a reply: the peer it opens. */
export function getBubbleOpenTarget(target: HTMLElement): PeerId | undefined {
  const bubble = target.closest<HTMLElement>('.bubble');
  if(!bubble) return;
  if(isReplyPress(target)) {
    const peerId = bubble.dataset.replyToPeerId;
    return peerId ? peerId.toPeerId() : undefined;
  }

  const named = target.closest<HTMLElement>('.peer-title[data-peer-id], .name[data-peer-id], .bubble-name-forwarded-avatar[data-peer-id]');
  const peerId = named?.dataset.peerId;
  return peerId ? peerId.toPeerId() : undefined;
}

/** A post's place in the visit a recommendation began: the opened post's parts with their own rank. */
export function getNewsVisitAttribution(visit: ChatNewsVisit, mid: number) {
  const opened = visit.opened[mid];
  return {
    recommendation_id: opened?.id ?? visit.recommendationId,
    recommendation_rank: opened?.rank ?? visit.rank,
    recommendation_role: opened ? 'opened' : 'neighbour'
  };
}

/** A broadcast channel the user can open (public, joined or in News): of another one nothing opens (tdesktop's `Reported`). */
export function isChannelToOpen(peerId: PeerId) {
  return peerId.isAnyChat() && isNewsChannel(apiManagerProxy.getChat(peerId.toChatId()));
}

/**
 * What a press on a name in a post reports (iOS): the header of a post forwarded from a broadcast channel opens that
 * channel at its post; another name opens in Telegram as a link does; the header of a forward from anyone else, nothing.
 */
export function getFeedNamedAction(message: Message.message, peerId: PeerId) {
  if(message.fwdFromId !== peerId) return {action: 'open_link', kind: 'in_app'} as const;
  if(isChannelToOpen(peerId)) return {action: 'open_channel', peerId, mid: message.fwd_from?.channel_post ?? 0} as const;
}

type FeedEventsSender = {
  reportEvent: (event: NewsFeedEvent, held?: boolean) => MaybePromise<string | number>,
  releaseEvent: (id: string | number, duration?: number) => unknown
};

/**
 * Sends `event` after ending the action `away` times: at once, or held and let go with the time it took — the time
 * away from its screen, or the listening of `played`. `holder` holds it: a timed action outlives the session it began in.
 */
export function reportFeedEvent(options: {
  event: NewsFeedEvent,
  timing: FeedOpenTiming,
  played?: FeedPlayedTrack,
  away: FeedAwayTimer,
  sender: FeedEventsSender,
  holder: FeedEventsSender
}) {
  const {event, timing, played, away} = options;
  away.end();
  if(timing === 'none' || (timing === 'played' && !played)) {
    return options.sender.reportEvent(event);
  }

  const id = Promise.resolve(options.holder.reportEvent(event, true));
  const release = (duration?: number): void => void id.then((id) => options.holder.releaseEvent(id, duration));
  if(timing === 'away') away.begin(release);
  else if(played) watchPlayedTime(played, release);
}

/**
 * The time `track` plays from now, as tdesktop counts a listening: the pauses left out, ended by another track, a stop,
 * or a pause of a minute. `done` gets nothing when it never played.
 */
export function watchPlayedTime(track: FeedPlayedTrack, done: (duration?: number) => void) {
  let elapsed = 0, startedAt = 0, played = false, timeout: number | undefined;
  const stopClock = () => {
    if(startedAt) elapsed += Date.now() - startedAt;
    startedAt = 0;
  };
  const finish = () => {
    stopClock();
    clearTimeout(timeout);
    appMediaPlaybackController.removeEventListener('play', onPlay);
    appMediaPlaybackController.removeEventListener('pause', onPause);
    appMediaPlaybackController.removeEventListener('stop', finish);
    done(played ? elapsed : undefined);
  };
  function onPlay(details: PlayingDetails) {
    if(details?.media !== track.media) {
      finish();
      return;
    }

    clearTimeout(timeout);
    played = true;
    startedAt ||= Date.now();
  }
  function onPause() {
    stopClock();
    clearTimeout(timeout);
    timeout = window.setTimeout(finish, MUSIC_LISTEN_PAUSE_LIMIT);
  }

  appMediaPlaybackController.addEventListener('play', onPlay);
  appMediaPlaybackController.addEventListener('pause', onPause);
  appMediaPlaybackController.addEventListener('stop', finish);
  const playing = appMediaPlaybackController.getPlayingDetails();
  if(playing?.media === track.media && !playing.media.paused) onPlay(playing);
  else onPause();
}

/**
 * One action at a time timed until its screen is in front again, as iOS times them: a link, Instant View, a viewer.
 * Not left within `AWAY_WAIT`, it was done in place and goes untimed; the next action ends it untimed.
 */
export class FeedAwayTimer {
  private current: {release: (duration?: number) => void, at: number, away: boolean, timeout: number} | undefined;

  /** Begun as the action is taken, on its screen: a popup asking first (a masked link's) is not being away. */
  public begin(release: (duration?: number) => void) {
    this.end();
    const current = this.current = {
      release,
      at: Date.now(),
      away: false,
      timeout: window.setTimeout(() => this.current === current && !current.away && this.end(), AWAY_WAIT)
    };
  }

  public setInFront(inFront: boolean) {
    const {current} = this;
    if(!current) return;
    if(!inFront) current.away = true;
    else if(current.away) this.end(Date.now() - current.at);
  }

  public end(duration?: number) {
    const {current} = this;
    if(!current) return;
    clearTimeout(current.timeout);
    this.current = undefined;
    current.release(duration);
  }
}

// Links that do something here instead of opening anything: a media timestamp, a bank card's menu, a search, a command.
const LOCAL_LINK_HANDLERS = new Set(['setMediaTimestamp', 'onBankCardClick', 'searchByHashtag', 'execBotCommand']);

/**
 * Presses in a link that do something else: a preview's picture, its site name, a spoiler; a link to a place on its
 * own page (a mention by name aside); a local action.
 */
const isNotAVisit = (target: HTMLElement, anchor: HTMLAnchorElement) => {
  const href = anchor.getAttribute('href');
  const callbackName = getAnchorCallbackName(anchor);
  return (anchor.dataset.follow === undefined && (href === '#' || (!!href && !!getFragmentOfHref(href)))) ||
    (!!callbackName && LOCAL_LINK_HANDLERS.has(callbackName)) ||
    !!target.closest('.webpage-preview-resizer, .webpage-name-tip, .media-spoiler');
};

/**
 * The presses in bubbles that open something the server does not see: `named` for a name or a reply header, `link` for
 * a link pressed, `report` for a link visit — at the press, or a masked one once its alert's Open follows it (iOS: a
 * cancel opened nothing).
 */
export function listenFeedPresses(
  listen: (type: string, listener: (e: MouseEvent) => void, options?: AddEventListenerOptions) => void,
  handlers: {
    named?: (target: HTMLElement, peerId: PeerId) => void,
    link?: (anchor: HTMLAnchorElement) => void,
    report: (anchor: HTMLAnchorElement, e?: MouseEvent) => void
  }
) {
  const onNamedPress = (e: MouseEvent) => {
    if(e.type === 'mousedown' ? e.button !== 0 : CLICK_EVENT_NAME !== 'click' && !isKeyboardClick(e)) return;
    const target = e.target as HTMLElement;
    const named = getBubbleOpenTarget(target);
    if(named) handlers.named?.(target, named);
  };
  // A preview opens by the bubbles' own press (on touch, its mousedown; the click after is swallowed); a link by its click.
  const isPress = (e: MouseEvent, anchor: HTMLAnchorElement) => !getHandlingAnchor(anchor).classList.contains('webpage') ?
    e.type === 'click' :
    e.type === CLICK_EVENT_NAME ? !e.button : CLICK_EVENT_NAME === 'click' || isKeyboardClick(e);
  const onLinkPress = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    if(getBubbleOpenTarget(target)) return;
    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    if(!anchor || !isPress(e, anchor)) return;
    // The first press unfolds the quote or reveals the spoiler; it isn't a link visit.
    if(isCutByFoldedQuote(anchor) || isUnderHiddenSpoiler(anchor) || isNotAVisit(target, anchor)) return;
    handlers.link?.(anchor);
    if(!isMaskedLink(anchor)) handlers.report(anchor, e);
  };

  if(handlers.named) {
    listen(CLICK_EVENT_NAME, onNamedPress, {capture: true});
    if(CLICK_EVENT_NAME !== 'click' && Modes.a11y) listen('click', onNamedPress, {capture: true});
  }

  listen('click', onLinkPress, {capture: true});
  if(CLICK_EVENT_NAME !== 'click') listen(CLICK_EVENT_NAME, onLinkPress, {capture: true});
  listen(MASKED_LINK_OPENED_EVENT, (e) => handlers.report(e.target as HTMLAnchorElement));
}

/**
 * Actions on channel posts the server does not see itself (`messages.reportFeedEvents`), as iOS and tdesktop send them:
 * a broadcast channel's own (surface `channel`, with the attribution of the visit a recommendation began), and a
 * channel's post forwarded elsewhere, under its channel and post, by the place (`discussion` in comments, `chat`, `bot`,
 * `group`; nothing from Saved Messages, tdesktop). Reactions and joining are the server's own to see.
 */
export class ChatFeedActions implements ChatFeedSink {
  private away = new FeedAwayTimer();

  constructor(private chat: Chat) {}

  private getSurface(): FeedSurface | undefined {
    const {chat} = this, {peerId} = chat;
    if(chat.type === ChatType.Discussion) {
      const root = chat.getMessage(makeFullMid(peerId, chat.threadId)) as Message.message;
      return isChannelPostDiscussion(root) ? 'discussion' : 'group';
    }

    if(chat.type !== ChatType.Chat || !peerId || peerId === rootScope.myId) return;
    if(peerId.isUser()) return apiManagerProxy.getUser(peerId.toUserId())?.pFlags?.bot ? 'bot' : 'chat';
    const place = apiManagerProxy.getChat(peerId.toChatId()) as MTChat;
    const channel = place?._ === 'channel' ? place : undefined;
    if(channel?.pFlags.broadcast) return 'channel';
    return place?._ === 'chat' || channel?.pFlags.megagroup ? 'group' : 'chat';
  }

  /** A channel post forwarded here: its channel and post, if the channel is one to open. */
  private getForwardedPost(message: Message.message) {
    const peerId = message.fwdFromId, mid = message.fwd_from?.channel_post;
    if(peerId && mid && isChannelToOpen(peerId)) return {peerId, mid};
  }

  private eventOf(message: Message.message | undefined, action: string, kind?: string): NewsFeedEvent | undefined {
    const surface = this.getSurface();
    if(!surface || !message || !message.mid || message.mid <= 0 || message.pending) return;
    if(surface !== 'channel') {
      const post = this.getForwardedPost(message);
      return post && {...post, action, surface, kind};
    }

    if(message.peerId !== this.chat.peerId) return;
    const {newsVisit} = this.chat;
    return {
      peerId: message.peerId,
      mid: message.mid,
      action,
      surface,
      kind,
      ...(newsVisit && getNewsVisitAttribution(newsVisit, message.mid))
    };
  }

  private report(event: NewsFeedEvent, timing: FeedOpenTiming, played?: FeedPlayedTrack) {
    const {appNewsManager} = this.chat.managers;
    reportFeedEvent({event, timing, played, away: this.away, sender: appNewsManager, holder: appNewsManager});
  }

  public openMedia(message: Message.message, kind: FeedMediaKind, timing: FeedOpenTiming, played?: FeedPlayedTrack) {
    const event = this.eventOf(message, 'open_media', kind);
    if(event) this.report(event, timing, played);
  }

  /** A channel post's own link copied: elsewhere the link is the place's, not the post's (tdesktop). */
  public copyLink(message: Message.message) {
    const event = this.getSurface() === 'channel' && this.eventOf(message, 'forward', 'copy_link');
    if(event) this.report(event, 'none');
  }

  /** The chat in front and being read: a timed action ends when it is again. */
  public setInFront(inFront: boolean) {
    this.away.setInFront(inFront);
  }

  /** A chat left or another one put in its place: what it times goes untimed. */
  public end() {
    this.away.end();
  }

  public attach(listen: Parameters<typeof listenFeedPresses>[0]) {
    // The part a link or a name is in: an album's caption or a grouped file may be a later part than the bubble's.
    const messageOf = (target: HTMLElement) => {
      const bubble = target.closest<HTMLElement>('.bubble');
      if(!bubble) return;
      const part = target.closest<HTMLElement>('.grouped-item[data-mid]')?.dataset.mid ?? bubble.dataset.textMid;
      const peerId = bubble.dataset.peerId;
      const fullMid = part ? (peerId ? makeFullMid(peerId.toPeerId(), +part) : undefined) : getBubbleFullMid(bubble);
      return fullMid ? this.chat.getMessage(fullMid) as Message.message : undefined;
    };

    listenFeedPresses(listen, {
      named: (target, peerId) => {
        const message = !isReplyPress(target) ? messageOf(target) : undefined;
        const named = message && getFeedNamedAction(message, peerId);
        // A channel's repost of its own post only scrolls to it (iOS).
        if(!message || !named || (named.action === 'open_channel' && peerId === this.chat.peerId)) return;
        const event = this.eventOf(message, named.action, named.action === 'open_link' ? named.kind : undefined);
        if(!event) return;
        if(named.action === 'open_link') this.report(event, 'away');
        else this.report({...event, peerId: named.peerId, mid: named.mid}, 'none');
      },
      report: (anchor, e) => {
        const {action, kind} = getFeedLinkAction(anchor, e);
        const event = this.eventOf(messageOf(anchor), action, kind);
        if(event) this.report(event, 'away');
      }
    });
  }
}
