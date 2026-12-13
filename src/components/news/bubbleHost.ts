import type {Message, MessageEntity, MessageMedia} from '@layer';
import type {AppManagers} from '@lib/managers';
import type Chat from '@components/chat/chat';
import type LazyLoadQueue from '@components/lazyLoadQueue';
import type {AnimationItemGroup} from '@components/animationIntersector';
import ListenerSetter from '@helpers/listenerSetter';
import type {MyDocument} from '@appManagers/appDocsManager';
import {ChatType} from '@components/chat/chatType';
import createBubblesScaffold from '@components/chat/bubblesScaffold';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import noop from '@helpers/noop';
import withTimeout from '@helpers/schedulers/withTimeout';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {sliceTextWithEntities, sliceTextWithEntitiesAtGraphemeBoundaries} from '@lib/richTextProcessor/sliceTextWithEntities';
import type {NewsPost} from '@components/news/feed';
import type {NewsPostText} from '@components/news/postText';
import styles from '@components/news/news.module.scss';

/**
 * A post of News as its channel draws it, as the iOS client draws an expanded post: its text, link preview (with its
 * Instant View), poll, file, voice message, round video, buttons, reply and forward headers and fact check are the
 * chat's own bubble — drawn by the chat's renderer, without the bubble's background (the bubble-free look), its author,
 * time and views left to the card's line. Its photos and videos are the card's gallery, and it has no reactions and no
 * comments, as on iOS.
 *
 * One hidden chat draws them for News (`ChatType.News`): it keeps no list and no input, tells nothing of a peer it is
 * on, and draws each post as of its own channel. Its clicks are taken where the bubbles are (`attachClicks`), with
 * the chat's own handling — a link preview, a reply, a poll's vote, a file, a button.
 */

/** An expanded post this long, or of this many lines, shows its start and Show more. */
const CUT_LENGTH = 420;
const CUT_LINES = 8;

/**
 * What a bubble is drawn of: the post whole; its start, cut at Show more; and, for one cut short whose link preview is
 * under its text, the rest — the preview and the buttons, drawn after Show more, which never sits under a link preview
 * (iOS `newsCollapsedMessageParts`)
 */
/** The longest a post's bubble waits for the message it answers to be loaded (`NewsBubbleHost.render`). */
const REPLY_WAIT = 1000;

export type NewsBubblePart = 'whole' | 'cut' | 'rest';

/** What a post's bubble says: its text, or a translation (`translated`): of a rich message, its translated blocks. */
export type NewsBubbleText = NewsPostText;

/** A photo, a video or a GIF goes to the card's gallery; a round video, a link preview and anything else to the bubble. */
export function isNewsGalleryMedia(media: MessageMedia) {
  if(media?._ === 'messageMediaPhoto') return !!media.photo;
  const document = media?._ === 'messageMediaDocument' && media.document as MyDocument;
  return !!document && (document.type === 'video' || document.type === 'gif');
}

/** Whether a post has anything the bubble draws besides its text: what makes a card of a post with no text or picture. */
export function hasNewsBubbleMedia(message: Message.message) {
  const media = message.media;
  return !!media && !isNewsGalleryMedia(media) && media._ !== 'messageMediaEmpty' && media._ !== 'messageMediaUnsupported';
}

/** Whether a post is cut at Show more: a long text, of a message's own (a rich message's blocks are drawn whole). */
export function isNewsPostLong(text: NewsBubbleText, message: Message.message) {
  const value = text.message ?? '';
  return !message.rich_message && (value.length > CUT_LENGTH || value.split('\n').length > CUT_LINES);
}

/**
 * What acts on its own text — a bare link, a mention, a hashtag, an address, a number, a date, a custom emoji: cut in two
 * it would act on another, so one the cut runs through is dropped, its start left plain (a bare link keeps its whole
 * address, as a link of its own), and none takes the "…" (iOS `newsCollapsedTextEntities`)
 */
const OWN_TEXT_ENTITIES: ReadonlySet<MessageEntity['_']> = new Set([
  'messageEntityUrl',
  'messageEntityMention',
  'messageEntityHashtag',
  'messageEntityCashtag',
  'messageEntityBotCommand',
  'messageEntityEmail',
  'messageEntityPhone',
  'messageEntityBankCard',
  'messageEntityTonAddress',
  'messageEntityCustomEmoji',
  // * an emoji's picture, where the browser has none, says its text alone
  'messageEntityEmoji',
  'messageEntityFormattedDate'
]);

/** Its start, the entities over it kept and one running across the cut joined to the "…" */
export function cutNewsText(text: NewsBubbleText): NewsBubbleText {
  const value = text.message ?? '';
  let end = Math.min(value.length, CUT_LENGTH);
  const lines = value.split('\n');
  if(lines.length > CUT_LINES) end = Math.min(end, lines.slice(0, CUT_LINES).join('\n').length);
  // * only the spaces and breaks the cut ends in go
  while(end > 0 && /\s/.test(value[end - 1])) --end;
  // * where the cut falls, between two characters drawn
  const cut = sliceTextWithEntities(value, [], 0, end).to;
  const entities = (text.entities ?? []).flatMap((entity): MessageEntity[] => {
    const entityEnd = entity.offset + entity.length;
    if(entity.offset >= cut || entityEnd <= cut) return [entity];
    if(entity._ === 'messageEntityUrl') {
      return [{_: 'messageEntityTextUrl', offset: entity.offset, length: entity.length, url: value.slice(entity.offset, entityEnd)}];
    }

    return OWN_TEXT_ENTITIES.has(entity._) ? [] : [entity];
  });
  const sliced = sliceTextWithEntitiesAtGraphemeBoundaries(value, entities, 0, cut, {keepCut: true});
  return {
    message: sliced.text + '…',
    entities: sliced.entities.map((entity) => entity.offset + entity.length === sliced.text.length && !OWN_TEXT_ENTITIES.has(entity._) ?
      {...entity, length: entity.length + 1} :
      entity)
  };
}

/**
 * Whether a post's link preview is drawn under its text — not over it (`invert_media`), as its chat draws it: one cut
 * short has it after Show more, a part of its own (the rest)
 */
function hasPreviewUnderText(message: Message.message) {
  return hasNewsBubbleMedia(message) && message.media._ === 'messageMediaWebPage' && !message.pFlags.invert_media;
}

/**
 * The message a part of a post is drawn of: the post's text (or the translation shown), what of its media is not the
 * gallery's, its buttons — its own, as iOS draws them: a button acts on the message it is drawn with, and another part's
 * of an album would act on this one — no reactions, no comments, one bubble of no album
 */
export function getNewsBubbleMessage(post: NewsPost, text: NewsBubbleText, part: NewsBubblePart): Message.message {
  const message = post.message;
  const media = hasNewsBubbleMedia(message) ? message.media : undefined;
  const isSplit = part !== 'whole' && hasPreviewUnderText(message);
  const rich = part === 'whole' ? (text.translated ? text.rich : message.rich_message) : undefined;
  // * a rich message's blocks say what it says: their text written out is the card's, not the bubble's, which would draw
  // * it too (an emoji alone, as a big one) — the message's own text, as its chat has it, beside them
  const shown = rich ? {message: message.message, entities: message.totalEntities ?? message.entities} :
    part === 'cut' ? cutNewsText(text) : part === 'rest' ? {message: '', entities: []} : text;
  return {
    ...message,
    message: shown.message ?? '',
    entities: shown.entities,
    totalEntities: shown.entities,
    media: isSplit && part === 'cut' ? undefined : media,
    reply_markup: isSplit && part === 'cut' ? undefined : message.reply_markup,
    reply_to: part === 'rest' ? undefined : message.reply_to,
    fwd_from: part === 'rest' ? undefined : message.fwd_from,
    fwdFromId: part === 'rest' ? undefined : message.fwdFromId,
    factcheck: part === 'cut' && isSplit ? undefined : message.factcheck,
    rich_message: rich,
    reactions: undefined,
    replies: undefined,
    grouped_id: undefined
  };
}

/** The parts a post is drawn in: whole, or cut — with the rest after Show more where its link preview goes there. */
export function getNewsBubbleParts(post: NewsPost, text: NewsBubbleText, showAll: boolean): NewsBubblePart[] {
  if(showAll || !isNewsPostLong(text, post.message)) return ['whole'];
  return hasPreviewUnderText(post.message) ? ['cut', 'rest'] : ['cut'];
}

/** The photos and videos of a post, in the order they were sent: its gallery, under the bubble. */
export function getNewsGallery(post: NewsPost) {
  return post.parts.filter((part) => isNewsGalleryMedia(part.media)).sort((a, b) => a.mid - b.mid);
}

/**
 * The chat a press in a post's bubble opens, as its chat's bubble does: a reply's (its message there), a forward's
 * source, a name. None for anything else — a link is its own (`getNewsLinkTarget`)
 */
export function getBubbleOpenTarget(target: HTMLElement): PeerId | undefined {
  const bubble = target.closest<HTMLElement>('.bubble');
  if(!bubble) return;
  if(target.closest('.reply')) {
    const peerId = bubble.dataset.replyToPeerId;
    return peerId ? peerId.toPeerId() : undefined;
  }

  const named = target.closest<HTMLElement>('.peer-title[data-peer-id], .name[data-peer-id]');
  return named ? named.dataset.peerId.toPeerId() : undefined;
}

export type NewsBubble = {
  element: HTMLElement,
  /** what it waits for to be drawn: its pictures, a sticker's first frame */
  promises: Promise<any>[],
  destroy: () => void
};

// * a rich message's translation by itself: its text written out may be the same in two languages (a table's alone)
const richIds = new WeakMap<object, number>();
let richId = 0;
const getRichId = (rich: object) => {
  let id = richIds.get(rich);
  if(id === undefined) richIds.set(rich, id = ++richId);
  return id;
};
const getTextKey = (text: NewsBubbleText, part: NewsBubblePart) => {
  return part + '\n' + !!text.translated + '\n' + (text.rich ? getRichId(text.rich) : '') + '\n' + (text.message ?? '') + '\n' +
    JSON.stringify(text.entities ?? []);
};

/**
 * How long the bubbles drawn ahead for a post wait for its card: those no card took by then go — drawn for a pointer
 * that rested on a cell and went on, or for a Show more never pressed — and a card that comes for them later draws its own
 */
const DRAWN_AHEAD_KEPT = 30e3;

type DrawnAhead = {post: NewsPost, byText: Map<string, Promise<NewsBubble | undefined>>, expiry?: number};

/**
 * The bubbles of the posts a page brings, drawn before its cards are shown (the feed's `prepare`), so a card has its
 * bubble from its first frame and keeps its height; the card that shows one takes it (and destroys it as it goes).
 * One drawn for a post no longer shown goes (`prune`), and so does one no card took a while (`DRAWN_AHEAD_KEPT`).
 */
export class NewsBubbles {
  // * by the post's key: a post made anew (an edit, its page read again) lets go of what was drawn for the one before
  private drawn = new Map<string, DrawnAhead>();
  private ready = new WeakMap<Promise<NewsBubble | undefined>, NewsBubble>();
  // * what a card has — taken drawn ahead, or drawn for it there and then: not drawn ahead again while that card has it
  private taken = new WeakMap<NewsPost, Set<string>>();
  // * where the clicks on the bubbles are taken, and what takes them for the host now
  private clickTargets: HTMLElement[] = [];
  private clicks = new ListenerSetter();

  constructor(private host: NewsBubbleHost) {}

  /**
   * Another account's: what was drawn for the one before goes, with its chat, and the clicks go to the new one's. What
   * was being drawn ahead for the old one stops (`isHost`)
   */
  public setHost(host: NewsBubbleHost) {
    this.letGoOfHost();
    this.host = host;
    this.clickTargets.forEach((element) => host.attachClicks(element, this.clicks));
  }

  /** whether the bubbles are still drawn by `host` (no account switch since it was read) */
  public isHost(host: NewsBubbleHost) {
    return this.host === host;
  }

  public getHost() {
    return this.host;
  }

  /** what is drawn ahead for `post` itself: what was drawn for an older copy of it goes */
  private drawnFor(post: NewsPost) {
    const drawn = this.drawn.get(post.key);
    if(drawn?.post === post) return drawn;
    this.drop(post.key);
  }

  private drop(postKey: string) {
    const drawn = this.drawn.get(postKey);
    if(!drawn) return;
    this.drawn.delete(postKey);
    clearTimeout(drawn.expiry);
    drawn.byText.forEach((promise) => promise.then((bubble) => bubble?.destroy(), noop));
  }

  /** drawn ahead: what is waited for is the bubble, not its pictures */
  public prepare(post: NewsPost, text: NewsBubbleText, part: NewsBubblePart) {
    const key = getTextKey(text, part);
    if(this.taken.get(post)?.has(key)) return Promise.resolve();
    let drawn = this.drawnFor(post);
    if(!drawn) this.drawn.set(post.key, drawn = {post, byText: new Map()});
    clearTimeout(drawn.expiry);
    drawn.expiry = window.setTimeout(() => this.drawn.get(post.key) === drawn && this.drop(post.key), DRAWN_AHEAD_KEPT);
    let promise = drawn.byText.get(key);
    if(!promise) {
      drawn.byText.set(key, promise = this.host.render(post, text, part));
      promise.then((bubble) => bubble && this.ready.set(promise, bubble), noop);
    }

    return promise.then(noop, noop);
  }

  /** the bubble drawn ahead, which the caller now has (as it is, or once drawn), or one drawn for it now */
  public take(post: NewsPost, text: NewsBubbleText, part: NewsBubblePart): NewsBubble | Promise<NewsBubble | undefined> {
    const drawn = this.drawnFor(post);
    const key = getTextKey(text, part);
    const promise = drawn?.byText.get(key);
    let taken = this.taken.get(post);
    if(!taken) this.taken.set(post, taken = new Set());
    taken.add(key);
    // * the card gone, it may be drawn ahead again (another card of it to come: the expanded view after a peek)
    const release = () => taken.delete(key);
    const held = (bubble: NewsBubble): NewsBubble => ({...bubble, destroy: () => {
      release();
      bubble.destroy();
    }});
    const hold = (drawing: Promise<NewsBubble | undefined>) => drawing.then((bubble) => {
      if(!bubble) release();
      return bubble && held(bubble);
    }, (err) => {
      release();
      throw err;
    });

    if(!promise) {
      return hold(this.host.render(post, text, part));
    }

    drawn.byText.delete(key);
    if(!drawn.byText.size) this.drop(post.key);

    const ready = this.ready.get(promise);
    return ready ? held(ready) : hold(promise);
  }

  /** A click on a bubble in `element` (the feed's list) is the chat's, as one in its own list — whichever host's. */
  public attachClicks(element: HTMLElement) {
    this.clickTargets.push(element);
    this.host.attachClicks(element, this.clicks);
  }

  /** those drawn ahead for posts not shown any more */
  public prune(isShown: (post: NewsPost) => boolean) {
    this.drawn.forEach((drawn, postKey) => isShown(drawn.post) || this.drop(postKey));
  }

  // * what was drawn by the host, its clicks and its chat go
  private letGoOfHost() {
    this.prune(() => false);
    this.clicks.removeAll();
    this.host.destroy();
  }

  public destroy() {
    this.letGoOfHost();
    this.clickTargets = [];
  }
}

export default class NewsBubbleHost {
  private chat: Chat;
  private ready: Promise<Chat>;
  private destroyed = false;
  private clickTargets: {element: HTMLElement, listenerSetter: ListenerSetter}[] = [];

  constructor(
    private managers: AppManagers,
    private options: {
      animationGroup: AnimationItemGroup,
      lazyLoadQueue: LazyLoadQueue,
      // * what brings an element of a bubble (a rich post's anchor) into sight: the feed's list, which the chat does not scroll
      scrollTo: (element: HTMLElement) => void
    }
  ) {}

  // * made once, on the channel of the first post it draws: any broadcast channel's, which every post of News is
  private getChat(peerId: PeerId) {
    // * the island's, of the account it was made for
    const {managers} = this;
    // * one that failed to open (its first post's channel not known yet) is not kept: the next bubble opens one anew, of
    // * its own post's channel, rather than every bubble after failing with it
    const ready = this.ready ??= (async() => {
      const {default: ChatClass} = await import('@components/chat/chat');
      const chat = this.chat = new ChatClass(hotReloadGuard.appImManager, managers, false, {sharedMedia: true});
      chat.isStandalone = true;
      chat.setType(ChatType.News);
      chat.animationGroup = this.options.animationGroup;
      chat.scrollHostTo = this.options.scrollTo;
      let result: Awaited<ReturnType<typeof chat.setPeer>>;
      try {
        result = await chat.setPeer({peerId, type: ChatType.News});
      } catch(err) {
        if(this.ready === ready) this.ready = undefined;
        if(this.chat === chat) this.chat = undefined;
        chat.destroy();
        throw err;
      }

      await result?.promise?.catch(noop);
      // * one let go of meanwhile (another account's) takes no clicks
      if(this.destroyed) {
        chat.destroy();
        return chat;
      }

      // * the feed's: it loads what comes near the feed's screen, where the bubbles are
      chat.bubbles.lazyLoadQueue = this.options.lazyLoadQueue;
      this.clickTargets.forEach(({element, listenerSetter}) => chat.bubbles.attachBubbleClicks(element, listenerSetter));
      return chat;
    })();
    return ready;
  }

  /** The bubble of a part of a post, as it is drawn: in the chat's own chain of classes, which its styles are under. */
  public async render(post: NewsPost, text: NewsBubbleText, part: NewsBubblePart): Promise<NewsBubble> {
    // * what it answers is loaded before it is drawn, a while at most: one that comes later the chat brings only into a
    // * bubble of its own history (`updateMessageReply`), which no post of News is
    const replied = post.message.reply_to && part !== 'rest' ?
      withTimeout(Promise.resolve(this.managers.appMessagesManager.fetchMessageReplyTo(post.message)).catch(noop), REPLY_WAIT) :
      undefined;
    const chat = await this.getChat(post.message.peerId);
    await replied;
    if(this.destroyed) return;

    const middlewareHelper = getMiddleware();
    const message = getNewsBubbleMessage(post, text, part);
    let rendered: Awaited<ReturnType<typeof chat.bubbles.renderPreviewBubble>>;
    try {
      // * a rich post's translation is drawn as its own blocks: one shown translated edits nothing of the post
      rendered = await chat.bubbles.renderPreviewBubble(message, middlewareHelper, !!text.rich);
    } catch(err) {
      // * what it drew before it failed goes: none is handed out to go with
      middlewareHelper.destroy();
      throw err;
    }

    const {bubble, result} = rendered;
    if(this.destroyed) {
      middlewareHelper.destroy();
      return;
    }

    // * A link preview's picture is as wide as the preview, in the shape the chat gave it — sized for the chat's bubbles,
    // * narrower than a post's text — and no taller than the media are (`.widePreview`)
    const preview = bubble.querySelector<HTMLElement>('.webpage:not(.has-square-photo) .webpage-preview');
    const previewWidth = parseFloat(preview?.style.width), previewHeight = parseFloat(preview?.style.height);
    if(previewWidth && previewHeight) {
      preview.style.setProperty('--ratio', '' + previewWidth / previewHeight);
      preview.classList.add(styles.widePreview);
    }

    // * the chain a bubble stands in, in a chat, without the chat's own layout
    const {column, group} = createBubblesScaffold('bubbles-inner news-bubbles is-bubbleless-standalone');
    group.append(bubble);
    return {
      element: column,
      promises: result?.promises ?? [],
      destroy: () => middlewareHelper.destroy()
    };
  }

  /** A click on a bubble in `element` (the feed's list) is the chat's, as one in its own list. */
  public attachClicks(element: HTMLElement, listenerSetter: ListenerSetter) {
    this.clickTargets.push({element, listenerSetter});
    this.chat?.bubbles.attachBubbleClicks(element, listenerSetter);
  }

  public destroy() {
    this.destroyed = true;
    this.chat?.destroy();
  }
}
