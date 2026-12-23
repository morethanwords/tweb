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

const CUT_LENGTH = 420;
const CUT_LINES = 8;

const REPLY_WAIT = 1000;

export type NewsBubblePart = 'whole' | 'cut' | 'rest';

export type NewsBubbleText = NewsPostText;

export function isNewsGalleryMedia(media: MessageMedia) {
  if(media?._ === 'messageMediaPhoto') return !!media.photo;
  const document = media?._ === 'messageMediaDocument' && media.document as MyDocument;
  return !!document && (document.type === 'video' || document.type === 'gif');
}

export function hasNewsBubbleMedia(message: Message.message) {
  const media = message.media;
  return !!media && !isNewsGalleryMedia(media) && media._ !== 'messageMediaEmpty' && media._ !== 'messageMediaUnsupported';
}

export function isNewsPostLong(text: NewsBubbleText, message: Message.message) {
  const value = text.message ?? '';
  return !message.rich_message && (value.length > CUT_LENGTH || value.split('\n').length > CUT_LINES);
}

/**
 * A truncated mention, hashtag or number could target something else. As on iOS, keep the prefix plain unless
 * the original URL can be preserved.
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
  'messageEntityEmoji',
  'messageEntityFormattedDate'
]);

export function cutNewsText(text: NewsBubbleText): NewsBubbleText {
  const value = text.message ?? '';
  let end = Math.min(value.length, CUT_LENGTH);
  const lines = value.split('\n');
  if(lines.length > CUT_LINES) end = Math.min(end, lines.slice(0, CUT_LINES).join('\n').length);
  while(end > 0 && /\s/.test(value[end - 1])) --end;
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

function hasPreviewUnderText(message: Message.message) {
  return hasNewsBubbleMedia(message) && message.media._ === 'messageMediaWebPage' && !message.pFlags.invert_media;
}

export function getNewsBubbleMessage(post: NewsPost, text: NewsBubbleText, part: NewsBubblePart): Message.message {
  const message = post.message;
  const media = hasNewsBubbleMedia(message) ? message.media : undefined;
  const isSplit = part !== 'whole' && hasPreviewUnderText(message);
  const rich = part === 'whole' ? (text.translated ? text.rich : message.rich_message) : undefined;
  // The flattened rich text is for compact cards only. Passing it alongside the blocks would render it twice.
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

export function getNewsBubbleParts(post: NewsPost, text: NewsBubbleText, showAll: boolean): NewsBubblePart[] {
  if(showAll || !isNewsPostLong(text, post.message)) return ['whole'];
  return hasPreviewUnderText(post.message) ? ['cut', 'rest'] : ['cut'];
}

export function getNewsGallery(post: NewsPost) {
  return post.parts.filter((part) => isNewsGalleryMedia(part.media)).sort((a, b) => a.mid - b.mid);
}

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
  promises: Promise<any>[],
  destroy: () => void
};

// Different translations of a table can have identical plain text.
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

const DRAWN_AHEAD_KEPT = 30e3;

type DrawnAhead = {post: NewsPost, byText: Map<string, Promise<NewsBubble | undefined>>, expiry?: number};

/**
 * `take` transfers ownership of a prepared bubble to the card. The cache expires unclaimed bubbles, including
 * abandoned peeks.
 */
export class NewsBubbles {
  private drawn = new Map<string, DrawnAhead>();
  private ready = new WeakMap<Promise<NewsBubble | undefined>, NewsBubble>();
  private taken = new WeakMap<NewsPost, Set<string>>();
  private clickTargets: HTMLElement[] = [];
  private clicks = new ListenerSetter();

  constructor(private host: NewsBubbleHost) {}

  public setHost(host: NewsBubbleHost) {
    this.letGoOfHost();
    this.host = host;
    this.clickTargets.forEach((element) => host.attachClicks(element, this.clicks));
  }

  public isHost(host: NewsBubbleHost) {
    return this.host === host;
  }

  public getHost() {
    return this.host;
  }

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

  public take(post: NewsPost, text: NewsBubbleText, part: NewsBubblePart): NewsBubble | Promise<NewsBubble | undefined> {
    const drawn = this.drawnFor(post);
    const key = getTextKey(text, part);
    const promise = drawn?.byText.get(key);
    let taken = this.taken.get(post);
    if(!taken) this.taken.set(post, taken = new Set());
    taken.add(key);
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

  public attachClicks(element: HTMLElement) {
    this.clickTargets.push(element);
    this.host.attachClicks(element, this.clicks);
  }

  public prune(isShown: (post: NewsPost) => boolean) {
    this.drawn.forEach((drawn, postKey) => isShown(drawn.post) || this.drop(postKey));
  }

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
      scrollTo: (element: HTMLElement) => void
    }
  ) {}

  private getChat(peerId: PeerId) {
    const {managers} = this;
    // The first channel may not be cached yet. Keeping a rejected promise would break every subsequent post.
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
      if(this.destroyed) {
        chat.destroy();
        return chat;
      }

      chat.bubbles.lazyLoadQueue = this.options.lazyLoadQueue;
      this.clickTargets.forEach(({element, listenerSetter}) => chat.bubbles.attachBubbleClicks(element, listenerSetter));
      return chat;
    })();
    return ready;
  }

  public async render(post: NewsPost, text: NewsBubbleText, part: NewsBubblePart): Promise<NewsBubble> {
    // Prefetch replies because `updateMessageReply` only patches bubbles in chat history.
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
      rendered = await chat.bubbles.renderPreviewBubble(message, middlewareHelper, !!text.rich);
    } catch(err) {
      middlewareHelper.destroy();
      throw err;
    }

    const {bubble, result} = rendered;
    if(this.destroyed) {
      middlewareHelper.destroy();
      return;
    }

    // Preserve the chat preview's aspect ratio when stretching it to the wider card.
    const preview = bubble.querySelector<HTMLElement>('.webpage:not(.has-square-photo) .webpage-preview');
    const previewWidth = parseFloat(preview?.style.width), previewHeight = parseFloat(preview?.style.height);
    if(previewWidth && previewHeight) {
      preview.style.setProperty('--ratio', '' + previewWidth / previewHeight);
      preview.classList.add(styles.widePreview);
    }

    const {column, group} = createBubblesScaffold('bubbles-inner news-bubbles is-bubbleless-standalone');
    group.append(bubble);
    return {
      element: column,
      promises: result?.promises ?? [],
      destroy: () => middlewareHelper.destroy()
    };
  }

  public attachClicks(element: HTMLElement, listenerSetter: ListenerSetter) {
    this.clickTargets.push({element, listenerSetter});
    this.chat?.bubbles.attachBubbleClicks(element, listenerSetter);
  }

  public destroy() {
    this.destroyed = true;
    this.chat?.destroy();
  }
}
