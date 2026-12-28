import {For, createEffect, createRenderEffect, createContext, useContext, Show, createSignal, createUniqueId, onCleanup, createMemo, on, Accessor, batch, children, untrack} from 'solid-js';
import type {JSX} from 'solid-js';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyPhoto} from '@appManagers/appPhotosManager';
import getFeedMediaKind from '@components/chat/feedMediaKind';
import {getFragmentOfHref} from '@lib/richTextProcessor/isFragmentHref';
import {Dynamic} from 'solid-js/web';
import {createStore, reconcile, unwrap} from 'solid-js/store';
import {
  Document,
  Page,
  PageBlock,
  PageButton,
  PageCaption,
  PageListOrderedItem,
  PageTableCell,
  PageTableRow,
  Photo,
  RichText
} from '@layer';
import wrapTelegramRichText from '@lib/richTextProcessor/wrapTelegramRichText';
import {getDocumentRowBlockId, isPageCaptionEmpty, isRichTextEmpty, RichMessageBubbleEdges, unwrapPageBlockCover} from '@lib/richMessage';
import {
  applyInstantViewMediaSize,
  getMaximumHeightMediaSize,
  getInstantViewHeadingPresentation,
  getPageButtonClasses,
  getPageButtonIcon,
  getPageButtonRowClasses,
  INSTANT_VIEW_MEDIA_MAX_HEIGHT,
  getPageMediaBox,
  getPageMediaSize,
  instantViewStyles as styles,
  type InstantViewHeadingLevel
} from '@components/instantViewFormatting';
import {orderedListCounterStyle, orderedListItemStyle} from '@components/instantViewList';
import {canonicalOrderedListType, getOrderedListTypePresentation, orderedListValues} from '@lib/richTextProcessor/orderedList';
import wrapRichText, {makeQuoteCollapsable} from '@lib/richTextProcessor/wrapRichText';
import classNames from '@helpers/string/classNames';
import {tryDecodeURIComponent} from '@helpers/string/parseUriParams';
import {addSameOriginForForeignPage, isWebPageUrl} from '@lib/richTextProcessor/matchUrlProtocol';
import {IconTsx} from '@components/iconTsx';
import GenericTable, {GenericTableCell, GenericTableRow} from '@components/genericTable';
import {SolidJSHotReloadGuardContextValue, useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {formatFullSentTime} from '@helpers/date';
import findUpClassName from '@helpers/dom/findUpClassName';
import findUpAnchorWithin from '@helpers/dom/findUpAnchorWithin';
import cancelEvent from '@helpers/dom/cancelEvent';
import {refocusIfLost} from '@helpers/dom/focusTrap';
import {attachClickEvent, isKeyboardClick} from '@helpers/dom/clickEvent';
import onQuoteClick, {OWN_PRESS_CLASS, expandFoldedQuotesAround, keepFoldCutControlsInert} from '@helpers/dom/onQuoteClick';
import isSelectionEmpty from '@helpers/dom/isSelectionEmpty';
import Scrollable, {ScrollableContext} from '@components/scrollable2';
import fastSmoothScroll, {fastSmoothScrollToStart} from '@helpers/fastSmoothScroll';
import Animated from '@helpers/solid/animations';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';
import {isMaskedUrlTrusted} from '@lib/richTextProcessor/isWhitelistedUrl';
import {CustomEmojiRendererElement} from '@lib/customEmoji/renderer';
import createMiddleware from '@helpers/solid/createMiddleware';
import type {Middleware} from '@helpers/middleware';
import MySuspense from '@helpers/solid/mySuspense';
import TelegramWebView from '@components/telegramWebView';
import getWebFileLocation from '@helpers/getWebFileLocation';
import makeGoogleMapsUrl from '@helpers/makeGoogleMapsUrl';
import {GeoPoint} from '@layer';
import GeoPin from '@components/geoPin';
import ScrollSaver from '@helpers/scrollSaver';
import windowSize from '@helpers/windowSize';
import {Message} from '@layer';
import {NULL_PEER_ID} from '@appManagers/constants';
import isPlayableDocument from '@appManagers/utils/docs/isPlayableDocument';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import Modes from '@config/modes';
import prepareAlbum, {ALBUM_ITEM_SPACING, ALBUM_MIN_WIDTH} from '@components/prepareAlbum';
import ripple from '@components/ripple';
import {observeResize} from '@components/resizeObserver';
import type AppMediaViewer from '@components/mediaViewer';
import openMediaViewerAt from '@components/mediaViewer/openAt';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {useAppSettings} from '@stores/appSettings';
import {StaticCheckbox} from '@components/staticCheckbox';
import {Latex, hydrateInlineMath} from '@components/instantViewMath';
import {getCodeBlockClickTarget} from '@helpers/dom/codeBlockClick';
import pressCodeBlock from '@components/pressCodeBlock';
import {isMediaSpoilerRevealed, onMediaSpoilerClick, removeSpoiler, resumeSpoilerVideo} from '@components/wrappers/mediaSpoiler';
import attachMediaSpoiler from '@components/wrappers/attachMediaSpoiler';
import {registerMediaPeekSource} from '@components/mediaPeek/sources';
import showTooltip from '@components/tooltip';
import {reconcileStablePageBlockEntries} from '@components/instantView/stablePageBlocks';
import {DETAILS_CONTENT_CLASS, expandDetailsAncestors, registerDetails} from '@components/instantView/details';
import {
  MessageTextLayoutEvent,
  MessageTextPhase,
  MessageTextRevealCoordinator,
  SolidInlineText
} from '@components/chat/bubbleParts/solidMessageText';
import {
  createRevealVisibilityScope,
  RevealVisibilityContext
} from '@components/chat/bubbleParts/solidMessageText/revealLeafBinding';
import copy from '@helpers/object/copy';
import {hasItemBlocks, ListItem} from '@appManagers/utils/richMessage/toggleChecklist';
import deepEqual from '@helpers/object/deepEqual';
import filterDisabledEntities, {
  MESSAGE_LINK_ENTITY_TYPES
} from '@lib/richTextProcessor/filterDisabledEntities';
import {
  CHATLESS_BUTTON_TYPES,
  RichPageButton,
  getButtonBackground,
  getPageButtonRowAlign,
  type ButtonBackground
} from '@components/wrappers/buttonTypes';
import {
  RICH_BUTTON_LINK_CLASS,
  copyUrlButtonAnchor,
  createUrlButtonAnchor
} from '@components/wrappers/urlButtonAnchor';
import {getRichTextButton, isRichTextButtonLink, RICH_TEXT_BUTTON_SELECTOR} from '@lib/richTextProcessor/richTextButtons';
import {EmojiTextTsx} from '@lib/richTextProcessor/wrapEmojiText';
import {TEXT_LINK_ATTRIBUTE} from '@helpers/dom/linkPress';
import type Chat from '@components/chat/chat';
import {setRichQuoteSource} from '@components/chat/richQuoteSources';
import {getRichQuoteNodeId} from '@lib/richQuote';
import isContentProtected from '@lib/widgetSandbox/protection';
import type wrapVideo from '@components/wrappers/video';

export type ReactiveInstantViewValue<T> = T | Accessor<T>;

export type InstantViewRichTextOptions = Parameters<typeof wrapRichText>[1];

export function hasInstantViewDisabledNavigation(options?: InstantViewRichTextOptions) {
  return !!(options?.noNavigation || options?.noLinks);
}

export function getInstantViewDisabledEntities(options?: InstantViewRichTextOptions) {
  const disabledEntities = options?.disabledEntities;
  if(!hasInstantViewDisabledNavigation(options)) return disabledEntities;
  if(!disabledEntities) return MESSAGE_LINK_ENTITY_TYPES;

  for(const type of MESSAGE_LINK_ENTITY_TYPES) {
    if(!disabledEntities.has(type)) {
      return new Set([...disabledEntities, ...MESSAGE_LINK_ENTITY_TYPES]);
    }
  }

  return disabledEntities;
}

export function readReactiveInstantViewValue<T>(value: ReactiveInstantViewValue<T>): T {
  return typeof(value) === 'function' ? (value as Accessor<T>)() : value;
}

type InstantViewContextValue = {
  webPageId?: Long,
  page: Page.page,
  chat?: Chat,
  message?: Message.message,
  sourceRevision: number,
  phase: MessageTextPhase,
  revealCoordinator?: MessageTextRevealCoordinator,
  onTextLayout?: (event: MessageTextLayoutEvent) => void,
  richTextOptions?: InstantViewRichTextOptions,
  anchorPrefix: string,
  openNewPage: (url: string) => void,
  collapse: () => void,
  scrollToAnchor: (anchor: string | undefined, instantly: boolean, element?: HTMLElement) => void,
  onMissingAnchor?: (retry?: () => void) => void,
  customEmojiRenderer: CustomEmojiRendererElement,
  referenceTooltipClose?: () => void,
  ready: boolean,
  savingScroll: boolean,
  displayTextDiff?: boolean,
  unfoldQuotes?: boolean,
  noForwards?: boolean,
  onChecklistToggle?: (path: number[], checked: boolean) => void,
  isAlive: () => boolean,
  navigationGeneration: number,
  media: Array<{ref: HTMLElement, media: Photo.photo | Document.document, caption: PageCaption}>,
  bubbleEdges?: InstantViewBubbleEdges
};

export type InstantViewBubbleEdges = {
  edges: Accessor<RichMessageBubbleEdges>,
  setTimeSlot: (index: number, slot: HTMLElement) => void,
  releaseTimeSlot: (slot: HTMLElement) => void
};

const InstantViewContext = createContext<InstantViewContextValue>();

function useInstantViewContext() {
  const context = useContext(InstantViewContext);
  if(!context) {
    throw new Error('InstantViewContext is missing');
  }
  return context;
}

function getAnchorElement(anchorPrefix: string, hash: string, doc: HTMLElement['ownerDocument'] = document) {
  const name = hash.slice(1);
  const element = doc.getElementById(anchorPrefix + name);
  if(element) return element;

  const decoded = tryDecodeURIComponent(name);
  return decoded !== name ? doc.getElementById(anchorPrefix + decoded) : null;
}

function revealAnchorElement(anchorPrefix: string, hash: string, found?: HTMLElement) {
  const element = found ?? getAnchorElement(anchorPrefix, hash) as HTMLElement;
  if(element) {
    expandDetailsAncestors(element);
    expandFoldedQuotesAround(element);
  }

  return element;
}


// an embed carries third-party markup: without a sandbox the frame keeps every default capability and an `html` embed inherits this origin.
// No `allow-modals`: a frame's alert() stops the whole tab and a loop of them never lets it go
const EMBED_SANDBOX_ATTRIBUTES = [
  'allow-scripts',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
  'allow-forms'
].join(' ');

// anchors are ids in a document every rich message of the chat shares: each page prefixes its own with a number and a `-` no number holds
let lastAnchorPrefix = 0;
const createAnchorPrefix = () => `iv${++lastAnchorPrefix}-`;

// the height in `resize_frame` is authored by the embedded document: it only ever grows the block to what a tall embed could plausibly need
const MAX_EMBED_VIEWPORTS = 4;

// an `html` embed's canonical link points at Telegram's own embed host, which serves the same markup: pointing the frame there isolates it on a real non-Telegram origin (inline needs an opaque origin, where provider widgets lack storage)
function extractEmbedUrl(html: string) {
  try {
    const href = new DOMParser().parseFromString(html, 'text/html')
    .querySelector('link[rel~="canonical" i]')
    ?.getAttribute('href')
    ?.trim();
    return getEmbedPageUrl(href);
  } catch(err) {
    return undefined;
  }
}

// the only URL a frame is pointed at is a web page's: `javascript:` would run as this page
function getEmbedPageUrl(href?: string) {
  if(!href) return;
  try {
    const url = new URL(href);
    return isWebPageUrl(url) ? url.href : undefined;
  } catch(err) {
    return undefined;
  }
}

function getEmbedSandbox(html?: string, url?: string) {
  if(html || !url) { // the embed document is ours — allow-same-origin would hand it this origin, which is the whole problem
    return EMBED_SANDBOX_ATTRIBUTES;
  }

  // a cross-origin `url` embed already loads under the provider's own origin; a same-origin frame with allow-same-origin could lift its own sandbox
  return addSameOriginForForeignPage(EMBED_SANDBOX_ATTRIBUTES, url);
}

function hasDisabledNavigation(context: InstantViewContextValue) {
  return hasInstantViewDisabledNavigation(context.richTextOptions);
}

function onClick(context: InstantViewContextValue, e: MouseEvent) {
  if(!e.target) return;
  const codeTarget = getCodeBlockClickTarget(e.target);
  if(codeTarget) {
    cancelEvent(e);
    pressCodeBlock(codeTarget);
    return;
  }

  const anchor = findUpClassName(e.target, 'anchor-url') as HTMLAnchorElement;
  if(anchor) {
    const href = anchor.getAttribute('href') || '';
    const fragment = getFragmentOfHref(href);
    if(!fragment || followFragment(context, anchor, fragment)) {
      if(fragment) cancelEvent(e);
      context.onMissingAnchor?.(undefined);
      return;
    }

    cancelEvent(e);
    const root = anchor.closest<HTMLElement>(`.${styles.InstantView}`);
    const sameLinks = () => Array.from(root?.querySelectorAll<HTMLAnchorElement>('a.anchor-url') ?? [])
    .filter((link) => link.getAttribute('href') === href);
    const index = sameLinks().indexOf(anchor);
    context.onMissingAnchor?.(() => {
      const link = index !== -1 ? sameLinks()[index] : undefined;
      if(!link) return;
      if(Modes.a11y) refocusIfLost(link);
      followFragment(context, link, fragment);
    });
  }
}

function followFragment(context: InstantViewContextValue, link: HTMLAnchorElement, name: string) {
  const target = getAnchorElement(context.anchorPrefix, name, link.ownerDocument);
  if(!target) {
    return false;
  }

  if(target.classList.contains('tg-reference')) {
    const textElement = document.createDocumentFragment();
    textElement.append(...Array.from(target.childNodes, (node) => node.cloneNode(true)));
    context.referenceTooltipClose?.();
    context.referenceTooltipClose = showTooltip({
      element: link,
      container: link.closest(`.${styles.InstantView}`) as HTMLElement || link.parentElement,
      vertical: 'top',
      textElement
    }).close;
    return true;
  }

  context.scrollToAnchor(name, false, target);
  return true;
}

export function InstantViewBlocks(props: {
  webPageId?: ReactiveInstantViewValue<Long | undefined>,
  page: ReactiveInstantViewValue<Page.page>,
  chat?: Chat,
  message?: ReactiveInstantViewValue<Message.message>,
  sourceRevision?: ReactiveInstantViewValue<number>,
  phase?: ReactiveInstantViewValue<MessageTextPhase>,
  richTextOptions?: ReactiveInstantViewValue<InstantViewRichTextOptions>,
  onTextLayout?: (event: MessageTextLayoutEvent) => void,
  revealCoordinator?: MessageTextRevealCoordinator,
  afterBlocks?: JSX.Element,
  openNewPage: (url: string) => void,
  collapse: () => void,
  scrollToElement?: (element: HTMLElement) => void,
  onMissingAnchor?: (retry?: () => void) => void,
  class?: string,
  contentClass?: string,
  paddings?: number,
  displayTextDiff?: boolean,
  // * a page shown without presses (a preview) shows its folded quotes whole: nobody could unfold them. A chat's preview
  // * does so by itself
  unfoldQuotes?: boolean,
  // * the content is protected, for a page shown without the message it comes from
  noForwards?: boolean,
  onChecklistToggle?: (path: number[], checked: boolean) => void,
  bubbleEdges?: InstantViewBubbleEdges,
  style?: JSX.CSSProperties
}) {
  let disposed = false;
  let navigationGeneration = 0;
  const customEmojiRenderer = CustomEmojiRendererElement.create({
    textColor: 'primary-text-color',
    middleware: createMiddleware().get(),
    renderNonSticker: true
  });

  const value: InstantViewContextValue = {
    get webPageId() {
      return readReactiveInstantViewValue(props.webPageId);
    },
    get page() {
      return readReactiveInstantViewValue(props.page);
    },
    chat: props.chat,
    get message() {
      return props.message === undefined ? undefined : readReactiveInstantViewValue(props.message);
    },
    get sourceRevision() {
      return props.sourceRevision === undefined ? 0 : readReactiveInstantViewValue(props.sourceRevision);
    },
    get phase() {
      return props.phase === undefined ? 'final' : readReactiveInstantViewValue(props.phase);
    },
    get richTextOptions() {
      return props.richTextOptions === undefined ? undefined : readReactiveInstantViewValue(props.richTextOptions);
    },
    onTextLayout: props.onTextLayout,
    revealCoordinator: props.revealCoordinator,
    ready: true,
    anchorPrefix: createAnchorPrefix(),
    openNewPage: (url) => {
      if(!hasDisabledNavigation(value)) props.openNewPage(url);
    },
    collapse: props.collapse,
    scrollToAnchor: (anchor, instantly, found) => {
      if(!anchor || hasDisabledNavigation(value)) {
        return;
      }

      const element = revealAnchorElement(value.anchorPrefix, anchor, found);
      if(element) {
        props.scrollToElement?.(element);
      }
    },
    customEmojiRenderer,
    savingScroll: false,
    isAlive: () => !disposed,
    get navigationGeneration() {
      return navigationGeneration;
    },
    get displayTextDiff() {
      return props.displayTextDiff;
    },
    get unfoldQuotes() {
      return props.unfoldQuotes;
    },
    get noForwards() {
      return props.noForwards;
    },
    get onChecklistToggle() {
      return props.onChecklistToggle;
    },
    get onMissingAnchor() {
      return hasDisabledNavigation(value) ? undefined : props.onMissingAnchor;
    },
    media: [],
    bubbleEdges: props.bubbleEdges
  };

  onCleanup(() => value.referenceTooltipClose?.());
  let policyInitialized = false;
  createEffect(() => {
    // `richTextOptions` is a value or an accessor of one, never a store: reading the getter is the whole dependency
    value.richTextOptions;
    if(policyInitialized) ++navigationGeneration;
    else policyInitialized = true;
  });
  onCleanup(() => {
    disposed = true;
    ++navigationGeneration;
  });

  return (
    <InstantViewContent
      value={value}
      class={props.class}
      contentClass={props.contentClass}
      paddings={props.paddings}
      style={props.style}
      afterBlocks={props.afterBlocks}
    />
  );
}

function InstantViewContent(props: {
  value: InstantViewContextValue,
  class?: string,
  contentClass?: string,
  paddings?: number,
  style?: JSX.CSSProperties,
  children?: JSX.Element,
  afterBlocks?: JSX.Element
}) {
  return (
    <InstantViewContext.Provider value={props.value}>
      <div
        dir={props.value.page.pFlags.rtl ? 'rtl' : 'ltr'}
        class={classNames(styles.RichText, styles.InstantView, props.class, 'text-overflow-wrap')}
        onClick={onClick.bind(null, props.value)}
        style={props.style}
      >
        {props.value.customEmojiRenderer}
        <div class={classNames(styles.InstantViewContent, styles.Blocks, props.contentClass)}>
          <StablePageBlocks
            blocks={props.value.page.blocks}
            path={[]}
            paddings={props.paddings ?? 2}
          />
          {props.afterBlocks}
        </div>
        {props.children}
      </div>
    </InstantViewContext.Provider>
  );
}

export function InstantView(props: {
  webPageId?: Long,
  page: Page.page,
  openNewPage: (url: string) => void,
  collapse: () => void,
  needFadeIn?: boolean,
  anchor?: string,
  onReady?: () => void
}) {
  let disposed = false;
  const [ready, setReady] = createSignal(false);
  const value: InstantViewContextValue = {
    get webPageId() {
      return props.webPageId;
    },
    get ready() {
      return ready();
    },
    get page() {
      return props.page;
    },
    sourceRevision: 0,
    phase: 'final',
    anchorPrefix: createAnchorPrefix(),
    openNewPage: props.openNewPage,
    collapse: props.collapse,
    scrollToAnchor: (anchor, instantly, found) => {
      const forceDuration = instantly ? 0 : undefined;
      if(!anchor) {
        fastSmoothScrollToStart(scrollableRef, 'y', forceDuration);
        return;
      }

      const element = revealAnchorElement(value.anchorPrefix, anchor, found);
      if(element) {
        fastSmoothScroll({container: scrollableRef, element, position: 'start', forceDuration});
      }
    },
    customEmojiRenderer: CustomEmojiRendererElement.create({
      textColor: 'primary-text-color',
      middleware: createMiddleware().get(),
      renderNonSticker: true
    }),
    savingScroll: false,
    isAlive: () => !disposed,
    navigationGeneration: 0,
    media: []
  };
  onCleanup(() => disposed = true);

  onCleanup(() => value.referenceTooltipClose?.());

  let firstAnchor = true;
  createEffect(() => {
    if(!ready()) {
      return;
    }

    const anchor = props.anchor;
    const _firstAnchor = firstAnchor;
    firstAnchor = false;
    if(_firstAnchor && !anchor) {
      return;
    }

    queueMicrotask(() => {
      value.scrollToAnchor(anchor, _firstAnchor);
    });
  });

  const {i18n, appImManager, rootScope} = useHotReloadGuard();
  const [appSettings] = useAppSettings();
  let scrollableRef!: HTMLDivElement;
  return (
    <Animated type="cross-fade" appear={props.needFadeIn} mode="add-remove">
      <MySuspense
        onReady={() => {
          setReady(true);
          props.onReady?.();
        }}
      >
        <Scrollable ref={scrollableRef} tabIndex={0}>
          <InstantViewContent
            value={value}
            paddings={2}
            style={{'--iv-scale': appSettings.instantView.scale.toFixed(3)}}
          >
            <div
              dir="auto"
              class={classNames(styles.InstantViewFooter, 'secondary')}
            >
              <Show when={props.page.views}>
                {(views) => (
                  <>
                    {i18n('Views', [views()])}
                    <Show when={value.webPageId !== undefined}>
                      {` • `}
                    </Show>
                  </>
                )}
              </Show>
              <Show when={value.webPageId !== undefined}>
                <a
                  class={styles.WrongLayout}
                  href="#"
                  onClick={async(e) => {
                    cancelEvent(e);
                    value.collapse();
                    const user = await rootScope.managers.appUsersManager.resolveUserByUsername('@previews');
                    if(!user) return;
                    const startParam = `webpage${value.webPageId}`;
                    appImManager.setInnerPeer({
                      peerId: user.id.toPeerId(false),
                      startParam
                    });
                  }}
                >
                  {i18n('InstantView.WrongLayout')}
                </a>
              </Show>
            </div>
          </InstantViewContent>
        </Scrollable>
      </MySuspense>
    </Animated>
  );
}

function _onMediaResult(
  ref: HTMLElement,
  width: number,
  height: number,
  paddings: number
) {
  applyInstantViewMediaSize(ref, width, height, paddings);
}

function onMediaResult(
  ref: HTMLDivElement,
  paddings: number,
  onSize?: (size: {width: number, height: number}) => void,
  single?: Photo.photo | Document.document
) {
  const {width, height} = ref.style;
  const widthNum = parseInt(width);
  const heightNum = parseInt(height);
  const shape = single && getPageMediaSize(single);
  _onMediaResult(ref, shape ? shape.w : widthNum, shape ? shape.h : heightNum, paddings);

  const r = {width: widthNum, height: heightNum};
  onSize?.(r);
  return r;
}

function findPagePhoto(context: InstantViewContextValue, id: string | number) {
  return unwrap(context.page.photos.find((photo) => photo.id === id)) as Photo.photo;
}

function getSingleMediaBox(
  media: Photo.photo | Document.document | undefined,
  grouped?: boolean
): {boxWidth?: number, boxHeight?: number, fillBox?: boolean} {
  if(grouped || !media) return {};
  const box = getPageMediaBox(getPageMediaSize(media));
  return {boxWidth: box.width, boxHeight: box.height, fillBox: true};
}

// a box is what tells wrapVideo the video is no album item (those wait for a press)
function getChatVideoOptions(
  doc: Document.document | undefined,
  context: InstantViewContextValue,
  grouped?: boolean
): Partial<Parameters<typeof wrapVideo>[0]> {
  const box = getSingleMediaBox(doc, grouped);
  const {chat} = context;
  if(!chat) return {noInfo: true, ...box, ...(doc?.type === 'video' && {canAutoplay: false})};
  const inlinePlayer = !grouped && chat.inlineVideoPlayer;
  const message = context.message;
  return {
    group: chat.animationGroup,
    autoDownload: chat.autoDownload,
    inlinePlayer: inlinePlayer ? {
      ...inlinePlayer,
      ...(message && {getRichMessage: () => context.message ?? message})
    } : undefined,
    ...box
  };
}

function findPageDocument(context: InstantViewContextValue, id: string | number) {
  return unwrap(context.page.documents.find((document) => document.id === id)) as Document.document;
}

function PageDocument(props: {documentId: Long}) {
  const context = useInstantViewContext();
  const {DocumentTsx} = useHotReloadGuard();
  const doc = createMemo(() => findPageDocument(context, props.documentId));
  const playsInMessage = createMemo(() => !!context.message && isPlayableDocument(doc()));
  const message = createMemo<Message.message>(() => (playsInMessage() && context.message) || {
    _: 'message',
    id: (Number(props.documentId) || 0) as number,
    peer_id: {_: 'peerUser', user_id: 0},
    date: 0,
    message: '',
    media: {
      _: 'messageMediaDocument',
      document: doc(),
      pFlags: {}
    },
    pFlags: {},
    mid: (Number(props.documentId) || 0) as number,
    peerId: NULL_PEER_ID
  });
  // Give each embedded audio a distinct slot so audios in the same message do not share a player.
  const slot = () => (context.page.documents.findIndex((document) => document.id === props.documentId) + 1) / 1000;

  return (
    <Show when={doc()}>
      <DocumentTsx
        class={classNames(styles.Padding, styles.Audio, OWN_PRESS_CLASS)}
        message={message()}
        doc={playsInMessage() ? doc() : undefined}
        slot={playsInMessage() ? slot() : undefined}
        withTime={false}
        clickable={!context.message}
        autoDownloadSize={context.chat ? context.chat.autoDownload.file : 10 * 1024 * 1024}
      />
    </Show>
  );
}

function Caption(props: {caption: PageCaption, quote?: (part: string) => (() => string) | undefined}) {
  return (
    <Show when={!isPageCaptionEmpty(props.caption)}>
      <div class={classNames(styles.Padding, styles.Caption)}>
        <Show when={!isRichTextEmpty(props.caption.text)}>
          <div class={styles.CaptionText} dir="auto">
            <RichTextRenderer text={props.caption.text} quote={props.quote?.('caption')} />
          </div>
        </Show>
        <Show when={!isRichTextEmpty(props.caption.credit)}>
          <div class={styles.CaptionCredit} dir="auto">
            <RichTextRenderer text={props.caption.credit} quote={props.quote?.('credit')} />
          </div>
        </Show>
      </div>
    </Show>
  );
}

function prepareMediaForViewer(
  ref: HTMLDivElement,
  media: Accessor<Photo.photo | Document.document>,
  caption: Accessor<PageCaption>,
  webPageId?: Accessor<Long | undefined>,
  url?: Accessor<string | undefined>
) {
  const context = useInstantViewContext();
  const hotReloadGuard = useHotReloadGuard();
  const item = {
    ref,
    get media() {
      return media();
    },
    get caption() {
      return caption();
    }
  };
  context.media.push(item);
  registerMediaPeekSource(ref, () => {
    const value = media();
    return value && {media: value};
  });

  if(Modes.a11y) ref.tabIndex = 0;
  ref.setAttribute('role', 'button');
  createEffect(() => {
    const label = hotReloadGuard.I18n.format(media()?._ === 'photo' ? 'AttachPhoto' : 'AttachVideo', true);
    if(ref.hasAttribute('role')) ref.setAttribute('aria-label', label);
  });
  ref.addEventListener('keydown', buttonKeyDown);

  onCleanup(() => {
    indexOfAndSplice(context.media, item);
  });

  return () => onMediaClick({
    context,
    ref,
    hotReloadGuard,
    webPageId: hasDisabledNavigation(context) ? undefined : webPageId?.(),
    url: hasDisabledNavigation(context) ? undefined : url?.()
  });
}

function getMediaItemsInDomOrder(context: InstantViewContextValue) {
  return context.media.filter((item) => item.media).sort((left, right) => {
    if(left.ref === right.ref) return 0;
    const position = left.ref.compareDocumentPosition(right.ref);
    if(position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if(position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });
}

function EmbedWebView(props: {
  block: PageBlock.pageBlockEmbed,
  context: InstantViewContextValue,
  onHeight: (height: number) => void
}) {
  const blockUrl = getEmbedPageUrl(props.block.url);
  const embedUrl = blockUrl || (props.block.html ? extractEmbedUrl(props.block.html) : undefined);
  const embedHtml = embedUrl ? undefined : props.block.html;
  const webView = new TelegramWebView({
    html: embedHtml,
    url: embedUrl,
    sandbox: getEmbedSandbox(embedHtml, embedUrl)
  });
  webView.iframe.classList.add(styles.EmbedIframe);
  webView.iframe.allowFullscreen = true;
  if(blockUrl) {
    webView.iframe.style.width = '100%';
    webView.iframe.style.height = '100%';
    webView.iframe.style.border = '0';
  }

  createEffect(() => {
    webView.iframe.scrolling = props.block.pFlags?.allow_scrolling ? 'yes' : 'no';
  });

  let cleaned = false;
  let restoreGeneration = 0;
  let ownsScrollSave = false;
  createEffect(() => {
    if(!props.context.ready) return;
    queueMicrotask(() => {
      if(!cleaned) webView.onMount();
    });
  });

  const scrollableContext = useContext(ScrollableContext);
  webView.addEventListener('resize_frame', ({height}) => {
    if(!height) return;

    height = Math.min(height, windowSize.height * MAX_EMBED_VIEWPORTS);

    const scrollSaver = props.context.savingScroll ?
      undefined :
      new ScrollSaver(scrollableContext!, '', false);
    if(scrollSaver) {
      props.context.savingScroll = true;
      ownsScrollSave = true;
      scrollSaver.save();
    }

    props.onHeight(height);
    if(scrollSaver) {
      const generation = ++restoreGeneration;
      queueMicrotask(() => {
        queueMicrotask(() => {
          if(cleaned || generation !== restoreGeneration) return;
          ownsScrollSave = false;
          props.context.savingScroll = false;
          scrollSaver.restore();
        });
      });
    }
  });

  onCleanup(() => {
    cleaned = true;
    ++restoreGeneration;
    if(ownsScrollSave) {
      ownsScrollSave = false;
      props.context.savingScroll = false;
    }
    webView.destroy();
  });

  return webView.iframe;
}

async function onMediaClick({
  context,
  ref,
  hotReloadGuard,
  webPageId,
  url
}: {
  context: InstantViewContextValue,
  ref: HTMLElement,
  hotReloadGuard: SolidJSHotReloadGuardContextValue,
  webPageId?: Long,
  url?: string
}) {
  const {rootScope, AppMediaViewer, I18n} = hotReloadGuard;
  if(!context.isAlive()) return;

  const navigationGeneration = context.navigationGeneration;
  const sourceRevision = context.sourceRevision;
  const navigationDisabled = hasDisabledNavigation(context);
  const disabledEntities = getInstantViewDisabledEntities(context.richTextOptions);
  if(navigationDisabled) {
    webPageId = undefined;
    url = undefined;
  }
  // The viewer gets messages of its own making: without the mark it would let the media of a protected chat be saved.
  const {chat, message: source} = context;
  const isProtected = context.noForwards || !!source && !!chat?.bubbles && isContentProtected(source, {
    canForward: chat.bubbles.canForward(source),
    chatNoForwards: chat.noForwards
  });
  const mediaItems = getMediaItemsInDomOrder(context);
  const promises = mediaItems.map(async({ref, media, caption}, index) => {
    const message = await rootScope.managers.appMessagesManager.generateStandaloneOutgoingMessage(NULL_PEER_ID);
    message.media = media._ === 'photo' ?
      {_: 'messageMediaPhoto', pFlags: {}, photo: media} :
      {_: 'messageMediaDocument', pFlags: {video: true}, document: media};
    message.id = message.mid = 0;
    message.date = media.date;
    message.fromId = NULL_PEER_ID;
    if(isProtected) message.pFlags.noforwards = true;

    if(!isRichTextEmpty(caption.text)) {
      const textWithEntities = wrapTelegramRichText(caption.text);
      message.totalEntities = disabledEntities ?
        filterDisabledEntities(textWithEntities.entities || [], disabledEntities) :
        textWithEntities.entities;
      message.message = textWithEntities.text;
    }

    if(url) {
      const string = I18n.format(
        IS_TOUCH_SUPPORTED ? 'InstantView.Media.Url.Touch' : 'InstantView.Media.Url',
        true
      ) + '\n';

      const addingString = string + url + '\n\n';

      message.message = addingString + message.message;
      message.totalEntities ||= [];
      message.totalEntities.forEach((entity) => {
        if(entity.offset !== undefined) {
          entity.offset += addingString.length;
        }
      });
      message.totalEntities.unshift({
        _: 'messageEntityTextUrl',
        offset: string.length,
        length: url.length,
        url: webPageId ?
          'tg://iv?url=' + encodeURIComponent(url) :
          url,
        safe: !!webPageId
      });
    }

    const target: NonNullable<AppMediaViewer['target']> & {element: HTMLElement} = {
      message,
      element: ref,
      mid: 0,
      peerId: NULL_PEER_ID,
      index
    };
    return target;
  });
  const targets = await Promise.all(promises);
  if(
    !context.isAlive() ||
    context.navigationGeneration !== navigationGeneration ||
    context.sourceRevision !== sourceRevision
  ) {
    return;
  }

  const currentMedia = getMediaItemsInDomOrder(context);
  if(
    currentMedia.length !== mediaItems.length ||
    currentMedia.some((item, index) => (
      item.ref !== mediaItems[index].ref ||
      !item.ref.isConnected
    ))
  ) {
    return;
  }

  const at = targets.findIndex(({element}) => element === ref);
  if(at === -1) return;
  const target = targets[at];
  // A rich message's picture or video is its message's media opened (News, a channel's post).
  const openedKind = context.message && getFeedMediaKind(mediaItems[at].media as MyPhoto | MyDocument);
  if(context.message && openedKind) context.chat?.bubbles?.openFeedMedia(context.message, openedKind, 'away');
  targets.forEach((target) => target.element = (
    target.element.querySelector(':scope > .media-container-aspecter, :scope > video') ||
    target.element.querySelector(':scope > .media-poster') || target.element.lastElementChild
  ) as HTMLElement);

  openMediaViewerAt({
    targets,
    at,
    target: target.element,
    Viewer: AppMediaViewer
  });
}

/** Made once per block: written as a prop, it would be a getter reading the parent's getter and so on, doubling the work of every block nested in it. */
function createChildPath(parentPath: () => number[] | undefined, index: () => number) {
  return createMemo(() => {
    const path = parentPath();
    return path && [...path, index()];
  });
}

export function TimeHostParagraph(props: {
  timeHost: boolean,
  firstText?: boolean,
  timeSlot: (slot: HTMLElement) => void,
  dir?: 'ltr' | 'rtl',
  children: JSX.Element
}) {
  return (
    <p
      dir={props.dir}
      class={classNames(styles.Padding, styles.Paragraph)}
      classList={{[styles.FirstText]: !!props.firstText, [styles.TimeHost]: props.timeHost}}
    >
      {props.children}
      {/* the bubble's time floats here when this is the message's last line; it is the last of the paragraph's nodes,
      so what is put before it stays before it */}
      <span ref={props.timeSlot} class={styles.TimeSlot} />
    </p>
  );
}

function RevealVisibility(props: {keepVisible?: Accessor<boolean>, children: JSX.Element}) {
  const context = useInstantViewContext();
  const scope = createRevealVisibilityScope(context.revealCoordinator, props.keepVisible);
  if(!scope) return props.children;

  const resolved = children(() => (
    <RevealVisibilityContext.Provider value={scope.tracker}>
      {props.children}
    </RevealVisibilityContext.Provider>
  ));

  createRenderEffect(() => {
    const hidden = scope.hidden();
    // Use an attribute instead of a class so reactive `class={...}` bindings on list items cannot clear it.
    for(const node of resolved.toArray()) {
      if(node instanceof HTMLElement) node.toggleAttribute('data-reveal-hidden', hidden);
    }
  });

  return resolved as unknown as JSX.Element;
}

function StablePageBlocks(props: {
  blocks: PageBlock[],
  paddings: number,
  noCaption?: boolean,
  path?: number[],
  render?: (block: PageBlock) => JSX.Element
}) {
  const context = useInstantViewContext();
  const entries = createStablePageBlockEntries(() => props.blocks);

  return (
    <For each={entries()}>{(entry, index) => {
      if(props.render) {
        return props.render(entry.block);
      }

      const path = createChildPath(() => props.path, index);
      const keepVisible = () => !!context.message && !props.path?.length && context.bubbleEdges?.edges().lastParagraph === index();
      return (
        <RevealVisibility keepVisible={keepVisible}>
          <BlockEmojiCanvas block={entry.block}>
            <Block block={entry.block} paddings={props.paddings} noCaption={props.noCaption} path={path()} />
          </BlockEmojiCanvas>
        </RevealVisibility>
      );
    }}</For>
  );
}

const BlockEmojiRendererContext = createContext<() => CustomEmojiRendererElement>();

// Give moving blocks their own emoji canvases so they carry their emoji while a shared canvas catches up during a details transition.
const BLOCKS_WITH_OWN_EMOJI_CANVAS: Set<PageBlock['_']> = new Set([
  'pageBlockTitle',
  'pageBlockSubtitle',
  'pageBlockHeader',
  'pageBlockSubheader',
  'pageBlockHeading1',
  'pageBlockHeading2',
  'pageBlockHeading3',
  'pageBlockHeading4',
  'pageBlockHeading5',
  'pageBlockHeading6',
  'pageBlockParagraph',
  'pageBlockThinking',
  'pageBlockFooter',
  'pageBlockKicker',
  'pageBlockList',
  'pageBlockOrderedList',
  'pageBlockBlockquote',
  'pageBlockBlockquoteBlocks',
  'pageBlockPullquote',
  'pageBlockButtonRow',
  'pageBlockTable',
  'pageBlockDetails'
]);

function BlockEmojiCanvas(props: {block: PageBlock, children: JSX.Element}) {
  if(!BLOCKS_WITH_OWN_EMOJI_CANVAS.has(props.block._)) {
    return props.children;
  }

  const context = useInstantViewContext();
  const middleware = createMiddleware().get();
  let renderer: CustomEmojiRendererElement | undefined, host: HTMLElement | undefined;
  const attach = () => {
    if(!renderer || !host || renderer.parentElement === host) return;
    host.classList.add(styles.EmojiCanvasHost);
    host.prepend(renderer);
  };

  const getRenderer = () => {
    if(!renderer) {
      const created = renderer = CustomEmojiRendererElement.create({
        textColor: context.customEmojiRenderer.textColor(),
        middleware,
        renderNonSticker: true
      });
      attach();
      return created;
    }

    return renderer;
  };

  const resolved = children(() => (
    <BlockEmojiRendererContext.Provider value={getRenderer}>
      {props.children}
    </BlockEmojiRendererContext.Provider>
  ));
  createEffect(() => {
    const nodes = resolved.toArray();
    host = nodes.length === 1 && nodes[0] instanceof HTMLElement ? nodes[0] : undefined;
    attach();
  });

  return resolved as unknown as JSX.Element;
}

function createStablePageBlockEntries(blocks: Accessor<PageBlock[]>) {
  const context = useInstantViewContext();
  let nextKey = 0;
  const createKey = () => `iv-block-${++nextKey}`;
  const blockSetters = new Map<string, (block: PageBlock) => void>();
  const createEntry = ({key, block}: ReturnType<typeof reconcileStablePageBlockEntries>[number]) => {
    const [reactiveBlock, setReactiveBlock] = createStore(copy(block));
    blockSetters.set(key, (nextBlock) => {
      const current = unwrap(reactiveBlock) as PageBlock & Record<string, unknown>;
      const next = unwrap(nextBlock) as PageBlock & Record<string, unknown>;
      const setProperty = setReactiveBlock as (...args: any[]) => void;
      Object.keys(current).forEach((property) => {
        if(!(property in next)) setProperty(property, undefined);
      });
      Object.keys(next).forEach((property) => {
        if(deepEqual(current[property], next[property])) return;
        if(isNestedPageBlockSnapshot(nextBlock, property)) {
          // the nested StablePageBlocks owner needs a new collection snapshot to reconcile identities: mutating by index would change media props on the old owners and race the nested reconciliation
          setProperty(property, copy(next[property]));
          return;
        }
        if(property === 'items') {
          // the same goes for the blocks of a list's items
          const items = current.items as ListItem[];
          (next.items as typeof items).forEach((item, index) => {
            const previous = items[index];
            if(previous && hasItemBlocks(previous) && hasItemBlocks(item) && !deepEqual(previous.blocks, item.blocks)) {
              setProperty(property, index, 'blocks', copy(item.blocks));
            }
          });
        }
        // merge nested arrays/objects in place: items without protocol ids would remount every sibling on each token if replaced
        setProperty(property, reconcile(next[property], {merge: true}));
      });
    });
    return {key, block: reactiveBlock as PageBlock};
  };
  const [entries, setEntries] = createSignal(
    reconcileStablePageBlockEntries([], blocks() || [], createKey).map(createEntry),
    {equals: false}
  );

  createEffect(on(
    [() => context.sourceRevision, blocks],
    ([, nextBlocks]) => {
      const previous = entries();
      const previousByKey = new Map(previous.map((entry) => [entry.key, entry]));
      const next = reconcileStablePageBlockEntries(previous, nextBlocks || [], createKey);
      const nextKeys = new Set(next.map((entry) => entry.key));

      batch(() => {
        const nextEntries = next.map((entry) => {
          const current = previousByKey.get(entry.key);
          if(!current) return createEntry(entry);
          blockSetters.get(entry.key)?.(entry.block);
          return current;
        });
        for(const key of blockSetters.keys()) {
          if(!nextKeys.has(key)) blockSetters.delete(key);
        }
        if(
          nextEntries.length !== previous.length ||
          nextEntries.some((entry, index) => entry !== previous[index])
        ) {
          setEntries(nextEntries);
        }
      });
    },
    {defer: true}
  ));

  return entries;
}

function isNestedPageBlockSnapshot(block: PageBlock, property: string) {
  return property === 'blocks' ||
    property === 'cover' ||
    property === 'items' && (
      block._ === 'pageBlockCollage' ||
      block._ === 'pageBlockSlideshow'
    );
}

function createMediaSpoilerAttacher(
  media: Accessor<Photo.photo | Document.document>,
  enabled: Accessor<boolean>
) {
  const [target, setTarget] = createSignal<{
    container: HTMLElement,
    size: {width: number, height: number},
    video?: HTMLVideoElement
  }>();
  let resume: HTMLVideoElement | undefined;
  createEffect(on([target, createMemo(enabled)], ([current, covered], previous) => {
    const source = media();
    if(!source || !current) return;
    const {container, video} = current;
    if(!covered) {
      if(video && resume === video) resumeSpoilerVideo(video, container);
      resume = undefined;
      return;
    }

    // Initially covered videos were created without autoplay. A later edit must respect a manual pause.
    if(video && (previous?.[0]?.video !== video || video.autoplay)) resume = video;
    const middleware = createMiddleware().get();
    let spoiler: HTMLElement | undefined;
    onCleanup(() => {
      if(resume && spoiler && isMediaSpoilerRevealed(spoiler)) resume = undefined;
      if(video && spoiler?.isConnected && Modes.a11y && spoiler.contains(container.ownerDocument.activeElement)) {
        removeSpoiler(spoiler);
      } else {
        spoiler?.remove();
      }
    });
    void attachMediaSpoiler(container, middleware, {
      animationGroup: 'chat',
      media: source,
      video,
      width: Math.max(1, current.size.width || current.container.clientWidth),
      height: Math.max(1, current.size.height || current.container.clientHeight),
      multiply: 0.3
    }, (mediaSpoiler) => {
      spoiler = mediaSpoiler;
      if(mediaSpoiler.tagName === 'BUTTON') {
        // The touch button reveals on mousedown. Its following click must not open the viewer.
        if(IS_TOUCH_SUPPORTED) mediaSpoiler.addEventListener('click', cancelEvent);
        return;
      }
      mediaSpoiler.setAttribute('role', 'button');
      mediaSpoiler.setAttribute('aria-label', 'Spoiler');
      const reveal = (event: Event) => onMediaSpoilerClick({mediaSpoiler, event});
      mediaSpoiler.addEventListener('click', reveal);
    }).catch(() => {});
  }));
  return (container: HTMLElement, size: {width: number, height: number}, video?: HTMLVideoElement) => {
    setTarget((current) => current?.container === container && current.video === video &&
      current.size.width === size.width && current.size.height === size.height ? current : {container, size, video});
  };
}

function toRoman(value: number) {
  if(value <= 0 || value >= 4000) {
    return '' + value;
  }

  const parts: Array<[number, string]> = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']
  ];
  let result = '';
  for(const [amount, marker] of parts) {
    while(value >= amount) {
      result += marker;
      value -= amount;
    }
  }

  return result;
}

function toAlpha(value: number) {
  if(value <= 0) {
    return '' + value;
  }

  let result = '';
  while(value > 0) {
    --value;
    result = String.fromCharCode(65 + value % 26) + result;
    value = Math.floor(value / 26);
  }

  return result;
}

function getOrderedListMarker(
  block: PageBlock.pageBlockOrderedList,
  item: PageListOrderedItem,
  value: number
) {
  if(item.num !== undefined && item.num !== '') {
    return '' + item.num;
  }

  const type = canonicalOrderedListType(item.type || block.type);
  switch(type) {
    case 'a':
      return toAlpha(value).toLowerCase();
    case 'A':
      return toAlpha(value);
    case 'i':
      return toRoman(value).toLowerCase();
    case 'I':
      return toRoman(value);
    default:
      return '' + value;
  }
}

function getOrderedListType(type?: string): '1' | 'a' | 'A' | 'i' | 'I' | undefined {
  return getOrderedListTypePresentation(type)?.htmlType as '1' | 'a' | 'A' | 'i' | 'I' | undefined;
}

function Block(props: {
  block: PageBlock,
  paddings: number,
  path?: number[],
  noCaption?: boolean,
  grouped?: boolean,
  onSize?: (size: {width: number, height: number}) => void,
}) {
  const block = props.block;

  const CaptionC: typeof Caption = props.noCaption ? (...args: any[]) => false : Caption;
  const blockContext = useInstantViewContext();
  const isBubbleEdge = (edge: Exclude<keyof RichMessageBubbleEdges, 'lastParagraphText'>) => {
    const edges = blockContext.bubbleEdges?.edges();
    const path = props.path;
    return !!edges && path?.length === 1 && edges[edge] === path[0];
  };
  const mediaEdgeClasses = () => ({
    [styles.FirstMedia]: isBubbleEdge('firstMedia'),
    [styles.LastMedia]: isBubbleEdge('lastMedia')
  });
  const mediaEdgeClass = () => classNames(...Object.entries(mediaEdgeClasses()).map(([name, on]) => on && name));
  const viewableMediaClass = () => classNames(
    styles.Media,
    styles.MediaViewable,
    OWN_PRESS_CLASS,
    !props.grouped && styles.MediaFrame,
    mediaEdgeClass()
  );
  const quote = (part: string) => props.path ? () => getRichQuoteNodeId(props.path ?? [], part) : undefined;

  switch(block._) {
    case 'pageBlockTitle':
    case 'pageBlockSubtitle':
    case 'pageBlockHeader':
    case 'pageBlockSubheader': {
      const nativeLevel = {pageBlockTitle: 1, pageBlockSubtitle: 2, pageBlockHeader: 3, pageBlockSubheader: 4}[block._];
      const level = (block as typeof block & {headingLevel?: number}).headingLevel || nativeLevel;
      const presentation = getInstantViewHeadingPresentation(Math.max(1, Math.min(6, level)) as InstantViewHeadingLevel);
      return (
        <Dynamic component={presentation.tag} class={presentation.class} classList={{[styles.FirstText]: isBubbleEdge('firstText')}}>
          <RichTextRenderer text={block.text} />
        </Dynamic>
      );
    }
    case 'pageBlockHeading1':
    case 'pageBlockHeading2':
    case 'pageBlockHeading3':
    case 'pageBlockHeading4':
    case 'pageBlockHeading5':
    case 'pageBlockHeading6': {
      const level = Number(block._.slice('pageBlockHeading'.length)) as InstantViewHeadingLevel;
      const presentation = getInstantViewHeadingPresentation(level);
      return (
        <Dynamic component={presentation.tag} class={presentation.class} classList={{[styles.FirstText]: isBubbleEdge('firstText')}}>
          <RichTextRenderer text={block.text} quote={quote('text')} />
        </Dynamic>
      );
    }
    case 'pageBlockParagraph': {
      const context = useInstantViewContext();
      const isTimeHost = () => isBubbleEdge('lastParagraph');
      let timeSlot: HTMLElement;
      createEffect(() => {
        if(!isTimeHost()) return;
        const bubbleEdges = context.bubbleEdges;
        const path = props.path;
        if(!bubbleEdges || !path) return;
        const slot = timeSlot;
        bubbleEdges.setTimeSlot(path[0], slot);
        onCleanup(() => bubbleEdges.releaseTimeSlot(slot));
      });
      return (
        <TimeHostParagraph firstText={isBubbleEdge('firstText')} timeHost={isTimeHost()} timeSlot={(slot) => timeSlot = slot}>
          <RichTextRenderer text={block.text} quote={quote('text')} />
          {/* in a message an empty paragraph is an empty line, as the other apps draw it */}
          {context.message && isRichTextEmpty(block.text) && <br />}
        </TimeHostParagraph>
      );
    }
    case 'pageBlockPreformatted': {
      return (
        <Show
          when={block.language === 'math'}
          fallback={<PreformattedCode text={block.text} language={block.language} quote={quote('text')} />}
        >
          <div
            ref={(element) => {
              const getId = quote('text');
              if(getId) setRichQuoteSource(element, getId);
            }}
            class={classNames(styles.Padding, styles.MathBlockWrapper)}
          >
            <BlockLatex source={richTextToString(block.text)} />
          </div>
        </Show>
      );
    }
    case 'pageBlockMath':
      return (
        <div
          ref={(element) => {
            const getId = quote('text');
            if(getId) setRichQuoteSource(element, getId);
          }}
          class={classNames(styles.Padding, styles.MathBlockWrapper)}
        >
          <BlockLatex source={block.source} />
        </div>
      );
    case 'pageBlockFooter':
      return <footer class={classNames(styles.Padding, styles.Footer, 'secondary')}><RichTextRenderer text={block.text} quote={quote('text')} /></footer>;
    case 'pageBlockDivider':
      return <div class={styles.Divider} />;
    case 'pageBlockOrderedList':
    case 'pageBlockList': {
      const isOrdered = block._ === 'pageBlockOrderedList';
      const orderedBlock = block as PageBlock.pageBlockOrderedList;
      const isChecklist = createMemo(() => block.items.length > 0 && block.items.every((item) => item.pFlags?.checkbox));
      const shouldHaveOwnNumbers = createMemo(() => isOrdered && orderedBlock.items.some((item) => item.num !== undefined && item.num !== ''));
      const orderedValues = createMemo(() => shouldHaveOwnNumbers() ? [...orderedListValues(
        orderedBlock.items.length,
        orderedBlock.start,
        !!orderedBlock.pFlags.reversed,
        (index) => orderedBlock.items[index].value
      )] : []);
      const {i18n} = useHotReloadGuard();
      const context = useInstantViewContext();
      return (
        <Dynamic
          component={isOrdered ? 'ol' : 'ul'}
          reversed={isOrdered ? orderedBlock.pFlags.reversed : undefined}
          start={isOrdered ? orderedBlock.start : undefined}
          type={isOrdered ? getOrderedListType(orderedBlock.type) : undefined}
          style={isOrdered ? orderedListCounterStyle(
            orderedBlock.start ?? (orderedBlock.pFlags.reversed ? orderedBlock.items.length : 1),
            !!orderedBlock.pFlags.reversed,
            orderedBlock.type
          ) : undefined}
          class={classNames(
            styles.List,
            isChecklist() && styles.ListChecklist,
            styles.BlockContainer,
            styles.BlockGutter,
            !isOrdered && styles.ListBullet,
            isOrdered && styles.ListOrdered,
            'browser-default'
          )}
        >
          <For each={block.items}>{(item, idx) => {
            const orderedItem = isOrdered ? item as PageListOrderedItem : undefined;
            const path = createChildPath(() => props.path, idx);
            return (
              <RevealVisibility>
                <li
                  class={classNames(styles.ListItem, shouldHaveOwnNumbers() && styles.ListItemHasNumber)}
                  data-checkbox={item.pFlags?.checkbox ? 'true' : undefined}
                  value={orderedItem?.value}
                  type={getOrderedListType(orderedItem?.type)}
                  style={orderedItem ? orderedListItemStyle(orderedItem.value, orderedItem.type) : undefined}
                >
                  {shouldHaveOwnNumbers() && (
                    <span class={styles.ListItemNumber}>
                      <EmojiTextTsx text={getOrderedListMarker(orderedBlock!, orderedItem!, orderedValues()[idx()])} />
                      {`. `}
                    </span>
                  )}
                  <Show when={item.pFlags?.checkbox}>
                    <Show
                      when={context.onChecklistToggle && props.path}
                      fallback={
                        <span class={styles.TaskCheckboxButton}>
                          <StaticCheckbox class={styles.TaskCheckbox} checked={item.pFlags?.checked} />
                        </span>
                      }
                    >
                      <button
                        type="button"
                        class={styles.TaskCheckboxButton}
                        role="checkbox"
                        aria-checked={!!item.pFlags?.checked}
                        aria-label={i18n(
                          item.pFlags?.checked ? 'ChecklistUncheck' : 'ChecklistCheck'
                        ).textContent || undefined}
                        onClick={(event) => {
                          event.stopPropagation();
                          context.onChecklistToggle!(
                            [...props.path!, idx()],
                            !item.pFlags?.checked
                          );
                        }}
                      >
                        <StaticCheckbox
                          class={styles.TaskCheckbox}
                          checked={item.pFlags?.checked}
                        />
                      </button>
                    </Show>
                  </Show>
                  <div class={styles.ListItemContent}>
                    {item._ === 'pageListItemText' || item._ === 'pageListOrderedItemText' ? (
                      <RichTextRenderer
                        text={item.text}
                        quote={path() ? () => getRichQuoteNodeId(path() ?? [], 'text') : undefined}
                      />
                    ) : (
                      <StablePageBlocks
                        blocks={item.blocks}
                        paddings={props.paddings + 1}
                        path={path()}
                      />
                    )}
                  </div>
                </li>
              </RevealVisibility>
            );
          }}</For>
        </Dynamic>
      );
    }
    case 'pageBlockButtonRow':
      return <PageButtonRow block={block} />;
    case 'pageBlockBlockquote':
    case 'pageBlockBlockquoteBlocks': {
      // * the app-standard quote (accent bar, tinted background, quote glyph) around one rich-text run or child blocks;
      // * an edit that folds or unfolds it builds it anew
      const blockquote = (collapsed: boolean) => (
        <CollapsableBlockquote
          collapsed={collapsed}
          class={block._ === 'pageBlockBlockquoteBlocks' ? styles.BlockContainer : undefined}
        >
          {block._ === 'pageBlockBlockquote' ?
            <RichTextRenderer text={block.text} quote={quote('text')} /> :
            <StablePageBlocks path={props.path} blocks={block.blocks} paddings={props.paddings + 1} />}
          <Show when={!isRichTextEmpty(block.caption)}>
            <div class={styles.BlockquoteCaption}>
              <RichTextRenderer text={block.caption} quote={quote('caption')} />
            </div>
          </Show>
        </CollapsableBlockquote>
      );
      return (
        <div class={classNames(styles.Padding, styles.BlockquoteWrapper)}>
          {/* a quote of blocks kept from before layer 234 has no flags */}
          <Show
            when={block.pFlags?.collapsed && !blockContext.unfoldQuotes && !blockContext.chat?.isPreview}
            fallback={blockquote(false)}
          >
            {blockquote(true)}
          </Show>
        </div>
      );
    }
    case 'pageBlockCover': {
      // a cover only presents its block, and a cover's cover the same one: a chain of them is one level, not one copy per cover
      const cover = createMemo(() => unwrapPageBlockCover(block.cover));
      return (
        <div>
          <StablePageBlocks blocks={[cover()]} paddings={props.paddings} render={(cover) => <Block block={cover} paddings={props.paddings} path={props.path} />} />
        </div>
      );
    }
    case 'pageBlockPhoto': {
      const context = useInstantViewContext();
      const {PhotoTsx} = useHotReloadGuard();
      const photo = createMemo(() => findPagePhoto(context, block.photo_id));
      const attachSpoiler = createMediaSpoilerAttacher(photo, () => !!block.pFlags.spoiler);
      let ref: HTMLDivElement, onClick: () => void;
      return (
        <>
          <PhotoTsx
            ref={(_ref) => {
              ref = _ref;
              onClick = prepareMediaForViewer(
                ref,
                photo,
                () => block.caption,
                () => block.webpage_id,
                () => block.url
              );
            }}
            class={viewableMediaClass()}
            photo={photo()}
            {...getSingleMediaBox(photo(), props.grouped)}
            withoutPreloader
            onResult={() => {
              const size = onMediaResult(ref, props.paddings, props.onSize, props.grouped ? undefined : photo());
              void attachSpoiler(ref, size);
            }}
            onClick={() => onClick()}
          />
          <CaptionC caption={block.caption} quote={quote} />
        </>
      );
    }
    case 'pageBlockVideo': {
      const context = useInstantViewContext();
      const {VideoTsx} = useHotReloadGuard();
      const doc = createMemo(() => findPageDocument(context, block.video_id));
      const attachSpoiler = createMediaSpoilerAttacher(doc, () => !!block.pFlags.spoiler);
      let ref: HTMLDivElement, onClick: () => void;
      return (
        <>
          <VideoTsx
            ref={(_ref) => {
              ref = _ref;
              onClick = prepareMediaForViewer(ref, doc, () => block.caption);
            }}
            doc={doc()}
            class={viewableMediaClass()}
            withoutPreloader
            withPreview
            {...getChatVideoOptions(doc(), context, props.grouped)}
            noAutoplayAttribute={!!block.pFlags.spoiler}
            onResult={(result) => {
              const size = onMediaResult(ref, props.paddings, props.onSize, props.grouped ? undefined : doc());
              attachSpoiler(ref, size, result?.video);
            }}
            onClick={() => onClick()}
          />
          <CaptionC caption={block.caption} quote={quote} />
        </>
      );
    }
    case 'pageBlockDocument':
    case 'pageBlockAudio':
      return (
        <>
          <PageDocument documentId={getDocumentRowBlockId(block)} />
          {/* a file's caption is no text of the message a quote takes, an audio's is */}
          <CaptionC caption={block.caption} quote={block._ === 'pageBlockAudio' ? quote : undefined} />
        </>
      );
    case 'pageBlockChannel': {
      const {PeerTitleTsx, appImManager} = useHotReloadGuard();
      const context = useInstantViewContext();
      const {collapse} = context;
      const peerId = block.channel.id.toPeerId(true);
      return (
        <div
          class={classNames(
            styles.SectionName,
            styles.Channel,
            OWN_PRESS_CLASS,
            !hasDisabledNavigation(context) && 'hover-effect',
            'text-bold'
          )}
          // the name is a press target of the chat's own (a bubble opens the peer of any `.peer-title`): while navigation is held back the block takes no press
          style={hasDisabledNavigation(context) ? {'pointer-events': 'none'} : undefined}
          onClick={() => {
            if(hasDisabledNavigation(context)) return;
            collapse();
            appImManager.setInnerPeer({peerId});
          }}
        >
          <PeerTitleTsx peerId={peerId} />
        </div>
      );
    }
    case 'pageBlockAuthorDate':
      return (
        <Show when={!isRichTextEmpty(block.author) || block.published_date}>
          <div
            class={classNames(
              styles.Padding,
              styles.AuthorDate,
              'secondary'
            )}
          >
            <Show when={!isRichTextEmpty(block.author)}>
              <span dir="auto"><RichTextRenderer text={block.author} /></span>
              {block.published_date ? ` • ` : undefined}
            </Show>
            <Show when={block.published_date}>
              <span dir="auto">{formatFullSentTime(block.published_date, true)}</span>
            </Show>
          </div>
        </Show>
      );
    case 'pageBlockAnchor':
      return (
        <div
          class={styles.Anchor}
          id={useInstantViewContext().anchorPrefix + block.name}
        />
      );
    case 'pageBlockTable': {
      const rowViews = new WeakMap<PageTableRow, GenericTableRow>();
      const cellViews = new WeakMap<PageTableCell, GenericTableCell>();
      const cellPositions = createMemo(() => {
        const positions = new Map<PageTableCell, string>();
        if(!props.path) return positions;
        block.rows.forEach((row, rowIndex) => row.cells.forEach((cell, cellIndex) => {
          if(!positions.has(cell)) positions.set(cell, `${rowIndex},${cellIndex}`);
        }));
        return positions;
      });
      const getCellView = (cell: PageTableCell) => {
        let view = cellViews.get(cell);
        if(view) return view;
        view = {
          // Defer rendering to the stable cell owner so changes to the rows leave its RichTextRenderer mounted.
          renderContent: () => cell.text ? (
            <RichTextRenderer
              text={cell.text}
              quote={props.path ? () => getRichQuoteNodeId(props.path ?? [], `cell:${cellPositions().get(cell)}`) : undefined}
            />
          ) : undefined,
          get header() {
            return cell.pFlags.header;
          },
          get colspan() {
            return cell.colspan;
          },
          get rowspan() {
            return cell.rowspan;
          },
          get alignCenter() {
            return cell.pFlags.align_center;
          },
          get alignRight() {
            return cell.pFlags.align_right;
          },
          get valignMiddle() {
            return cell.pFlags.valign_middle;
          },
          get valignBottom() {
            return cell.pFlags.valign_bottom;
          }
        };
        cellViews.set(cell, view);
        return view;
      };
      const getRowView = (row: PageTableRow) => {
        let view = rowViews.get(row);
        if(view) return view;
        view = {
          get cells() {
            return row.cells.map(getCellView);
          }
        };
        rowViews.set(row, view);
        return view;
      };
      const rows = createMemo<GenericTableRow[]>(() => block.rows.map(getRowView));

      return (
        <div class={styles.TableWrapper}>
          <Show when={!isRichTextEmpty(block.title)}>
            <div class={classNames(styles.TableName, 'text-bold')}>
              <RichTextRenderer text={block.title} quote={quote('title')} />
            </div>
          </Show>
          <div class={classNames(styles.Table, block.pFlags.compact && styles.TableCompact)}>
            <GenericTable
              rows={rows()}
              bordered={block.pFlags.bordered}
              striped={block.pFlags.striped}
            />
          </div>
        </div>
      );
    }
    case 'pageBlockRelatedArticles': {
      const {PhotoTsx} = useHotReloadGuard();
      return (
        <>
          <div class={styles.SectionName}>
            <RichTextRenderer text={block.title} />
          </div>
          <For each={block.articles}>{(article, idx) => {
            const context = useInstantViewContext();
            // a stringified '0' names no webpage either, see `wrapTelegramRichText`
            const wrapped = createMemo(() => article.webpage_id && article.webpage_id !== '0' ?
              wrapUrl('tg://iv?url=' + encodeURIComponent(article.url), true) :
              wrapUrl(article.url));
            // the title is not the address: a page with no Instant View is asked about, as a text link is
            const onclick = createMemo(() => wrapped().onclick || (isMaskedUrlTrusted(wrapped().url) ? undefined : 'showMaskedAlert'));
            const photo = createMemo(() => article.photo_id ?
              findPagePhoto(context, article.photo_id) :
              undefined);
            return (
              <>
                {idx() && <div class={styles.Border} />}
                <a
                  dir="auto"
                  href={hasDisabledNavigation(context) ? undefined : wrapped().url}
                  target={wrapped().onclick ? undefined : '_blank'}
                  rel={wrapped().onclick ? undefined : 'noopener noreferrer'}
                  aria-disabled={hasDisabledNavigation(context)}
                  class={classNames(
                    styles.RelatedArticle,
                    photo() && styles.WithPhoto,
                    !hasDisabledNavigation(context) && 'hover-effect'
                  )}
                  // @ts-ignore
                  attr:onclick={hasDisabledNavigation(context) || !onclick() ? undefined : onclick() + '(this)'}
                >
                  <div class={classNames(styles.RelatedArticleTitle, 'text-bold')}>
                    <RichTextRenderer text={{_: 'textPlain', text: article.title || ''}} />
                  </div>
                  <div class={styles.RelatedArticleDescription}>
                    <RichTextRenderer text={{_: 'textPlain', text: article.description || ''}} />
                  </div>
                  <div class={classNames(styles.RelatedArticleAuthor, 'secondary')}>
                    <Show when={article.author}>
                      {(author) => (
                        <>
                          <RichTextRenderer text={{_: 'textPlain', text: author()}} />
                          {` • `}
                        </>
                      )}
                    </Show>
                    <Show when={article.published_date}>
                      {(publishedDate) => (
                        <span dir="auto">{formatFullSentTime(publishedDate(), true)}</span>
                      )}
                    </Show>
                  </div>
                  <Show when={photo()}>
                    {(photo) => (
                      <PhotoTsx
                        photo={photo() as Photo.photo}
                        class={styles.RelatedArticlePhoto}
                        boxWidth={100}
                        boxHeight={100}
                        withoutPreloader
                      />
                    )}
                  </Show>
                </a>
              </>
            );
          }}</For>
        </>
      );
    }
    case 'pageBlockEmbed': {
      const context = useInstantViewContext();
      const {PhotoTsx} = useHotReloadGuard();
      const isFullWidth = () => block.pFlags?.full_width;
      const posterPhoto = createMemo(() => block.poster_photo_id ?
        findPagePhoto(context, block.poster_photo_id) :
        undefined);

      const [height, setHeight] = createSignal(0);
      let mediaRef!: HTMLDivElement;
      const canMountWebView = () => !hasDisabledNavigation(context) && !!(block.html || getEmbedPageUrl(block.url));
      createEffect(() => {
        const width = block.w || 4;
        const blockHeight = block.h || 3;
        const paddings = Math.max(isFullWidth() ? 0 : 2, props.paddings);
        if(mediaRef) _onMediaResult(mediaRef, width, blockHeight, paddings);
      });
      createEffect(() => {
        if(!canMountWebView()) setHeight(0);
      });

      return (
        <>
          <div
            ref={mediaRef}
            class={classNames(
              styles.Media,
              styles.MediaFrame,
              OWN_PRESS_CLASS,
              !isFullWidth() && styles.EmbedAutoWidth,
              !!height() && styles.EmbedHasHeight
            )}
            style={{
              '--height': height() && height() + 'px'
            }}
          >
            <Show
              when={canMountWebView()}
              fallback={
                <Show when={posterPhoto()}>
                  {(posterPhoto) => <PhotoTsx photo={posterPhoto()} withoutPreloader />}
                </Show>
              }
            >
              <EmbedWebView block={block} context={context} onHeight={setHeight} />
            </Show>
          </div>
          <CaptionC caption={block.caption} />
        </>
      );
    }
    case 'pageBlockEmbedPost': {
      const context = useInstantViewContext();
      const {Row, PhotoTsx} = useHotReloadGuard();
      const authorPhoto = createMemo(() => block.author_photo_id ?
        findPagePhoto(context, block.author_photo_id) :
        undefined);

      return (
        <div class={classNames(styles.Post, styles.BlockGutter)}>
          <div class={styles.PostBorder} />
          <Row class={styles.PostAuthor}>
            <Row.Title class="text-bold">
              <RichTextRenderer text={{_: 'textPlain', text: block.author}} />
            </Row.Title>
            <Show when={block.date}>
              <Row.Subtitle>{formatFullSentTime(block.date, true)}</Row.Subtitle>
            </Show>
            <Row.Media size="abitbigger">
              <Show when={authorPhoto()}>
                {(photo) => (
                  <PhotoTsx
                    class={styles.PostAuthorPhoto}
                    photo={photo()}
                    withoutPreloader
                    boxWidth={42}
                    boxHeight={42}
                  />
                )}
              </Show>
            </Row.Media>
          </Row>
          <div class={styles.BlockContainer}>
            <StablePageBlocks blocks={block.blocks} paddings={props.paddings + 1} />
            <CaptionC caption={block.caption} />
          </div>
        </div>
      );
    }
    case 'pageBlockSlideshow': {
      const {Slideshow} = useHotReloadGuard();
      const items = createStablePageBlockEntries(() => block.items);
      const [sizes, setSizes] = createSignal<Record<string, {height: number, width: number}>>({});
      const aspectRatio = () => {
        const size = getMaximumHeightMediaSize(items().map((item) => sizes()[item.key]).filter(Boolean));
        return size ? size.width / size.height : 16 / 9;
      };

      return (
        <>
          <Slideshow
            aspectRatio={aspectRatio()}
            class={classNames(styles.Slideshow, styles.MediaFrame, OWN_PRESS_CLASS, mediaEdgeClass())}
            items={items()}
            getItemKey={(item) => item.key}
          >
            {(item, idx) => {
              const path = createChildPath(() => props.path, () => idx);
              return (
                <Block
                  block={item.block}
                  paddings={0}
                  path={path()}
                  noCaption
                  grouped
                  onSize={(size) => {
                    setSizes((current) => {
                      if(
                        current[item.key]?.width === size.width &&
                        current[item.key]?.height === size.height
                      ) return current;
                      const next = {...current};
                      next[item.key] = size;
                      return next;
                    });
                  }}
                />
              );
            }}
          </Slideshow>
          <CaptionC caption={block.caption} quote={quote} />
        </>
      );
    }
    case 'pageBlockMap':
    case 'inputPageBlockMap': {
      const context = useInstantViewContext();
      const geo = block.geo._ === 'inputGeoPoint' ? {
        ...block.geo,
        _: 'geoPoint' as const,
        access_hash: 0
      } : block.geo as GeoPoint.geoPoint;
      const url = makeGoogleMapsUrl(geo);
      const location = getWebFileLocation(geo, block.w, block.h, block.zoom);
      const {PhotoTsx, confirmOpenGoogleMaps} = useHotReloadGuard();

      return (
        <>
          <a
            ref={(ref) => {
              _onMediaResult(
                ref,
                block.w,
                block.h,
                props.paddings
              );
            }}
            href={hasDisabledNavigation(context) ? undefined : url}
            target="_blank"
            aria-disabled={hasDisabledNavigation(context)}
            onClick={(e) => {
              cancelEvent(e);
              if(!hasDisabledNavigation(context)) void confirmOpenGoogleMaps(geo);
            }}
            class={classNames(styles.Map, styles.MediaFrame, OWN_PRESS_CLASS, mediaEdgeClass())}
            style={{'--max-height': block.h + 'px'}}
          >
            <PhotoTsx
              photo={location}
              class={styles.Media}
              withoutPreloader
              // the map's box stands while its picture comes: a block drawn again does not shrink its bubble for a moment
              fallback={<div class={styles.Media} />}
            />
            <GeoPin />
          </a>
          <CaptionC caption={block.caption} quote={quote} />
        </>
      );
    }
    case 'pageBlockKicker':
      return (
        <div class={classNames(styles.Padding, styles.Kicker, 'text-bold')}>
          <RichTextRenderer text={block.text} />
        </div>
      );
    case 'pageBlockThinking':
      return (
        <p class={classNames(styles.Padding, styles.Paragraph, styles.Thinking)}>
          <RichTextRenderer text={block.text} quote={quote('text')} />
        </p>
      );
    case 'pageBlockPullquote':
      return (
        // The composer reads these data attributes on paste to recover the pullquote from the copied markup.
        <div class={classNames(styles.Pullquote, 'quote-like')} data-pullquote="">
          <div class={classNames(styles.PullquoteText, 'text-italic')} data-pullquote-text="">
            <RichTextRenderer text={block.text} quote={quote('text')} />
          </div>
          <Show when={!isRichTextEmpty(block.caption)}>
            <div class={classNames(styles.BlockquoteCaption, styles.PullquoteAuthor, 'text-bold')} data-pullquote-caption="">
              <RichTextRenderer text={block.caption} quote={quote('caption')} />
            </div>
          </Show>
        </div>
      );
    case 'pageBlockDetails': {
      const [open, setOpen] = createSignal(!!block.pFlags.open);
      let userToggled = false;
      createEffect(() => {
        const serverOpen = !!block.pFlags.open;
        if(!userToggled) setOpen(serverOpen);
      });
      const summaryId = createUniqueId();
      const contentId = createUniqueId();
      let content: HTMLDivElement;
      createEffect(() => {
        content.inert = !open();
      });
      return (
        <div class={classNames(styles.Details)}>
          <button
            type="button"
            id={summaryId}
            class={classNames(styles.DetailsSummary, 'hover-effect')}
            aria-expanded={open()}
            aria-controls={contentId}
            onClick={() => {
              userToggled = true;
              setOpen(!open());
            }}
          >
            <IconTsx
              icon="down"
              class={classNames(styles.DetailsIcon, open() && styles.DetailsIconOpen)}
            />
            <div class={classNames(styles.DetailsTitle, 'text-bold')}>
              <RichTextRenderer text={block.title} quote={quote('title')} />
            </div>
          </button>
          <div
            ref={(ref) => {
              content = ref;
              registerDetails(ref, {isOpen: open, setOpen});
            }}
            id={contentId}
            role="region"
            aria-labelledby={summaryId}
            aria-hidden={!open()}
            class={classNames(
              styles.DetailsContent,
              DETAILS_CONTENT_CLASS,
              open() && styles.DetailsContentOpen
            )}
          >
            <div class={styles.DetailsContentInner}>
              <StablePageBlocks path={props.path} blocks={block.blocks} paddings={props.paddings} />
            </div>
          </div>
        </div>
      );
    }
    case 'pageBlockCollage': {
      let ref!: HTMLDivElement;
      const map: Map<HTMLDivElement, {width: number, height: number}> = new Map();
      const [sizeRevision, setSizeRevision] = createSignal(0);
      // Keep one owner per collage item across album rows so moving it to another row preserves its media and playback.
      const items = createStablePageBlockEntries(() => block.items);
      const ret = (
        <div
          ref={ref}
          class={classNames(styles.Collage, styles.Media, styles.MediaFrame)}
          classList={mediaEdgeClasses()}
        >
          <For each={items()}>{(item, index) => {
            let ref!: HTMLDivElement;
            const path = createChildPath(() => props.path, index);
            onCleanup(() => {
              map.delete(ref);
              setSizeRevision((revision) => revision + 1);
            });
            const ret = (
              <div
                ref={ref}
                class={styles.CollageItem}
              >
                <Block
                  block={item.block}
                  paddings={props.paddings}
                  path={path()}
                  grouped
                  onSize={(size) => {
                    map.set(ref, size);
                    setSizeRevision((revision) => revision + 1);
                  }}
                />
              </div>
            );

            return ret;
          }}</For>
        </div>
      );

      // laid out at the width it is shown at: the page stretches the collage, which would stretch a narrower layout's gaps
      const [layoutWidth, setLayoutWidth] = createSignal(0);
      onCleanup(observeResize(ref, (entry) => setLayoutWidth(Math.round(entry.contentRect.width))));

      createEffect(() => {
        sizeRevision();
        const currentItems = items();
        currentItems.map((item) => item.key);
        const length = currentItems.length;
        const sizes = Array.from(ref.children).map((element) => map.get(element as HTMLDivElement))
        .filter((size): size is {width: number, height: number} => !!size)
        .map(({width, height}) => ({w: width, h: height}));
        if(!length || sizes.length !== length) return;
        const {width, height, stacked} = prepareAlbum({
          container: ref,
          items: sizes,
          maxWidth: layoutWidth() || (ref.isConnected && ref.clientWidth) || 400,
          minWidth: ALBUM_MIN_WIDTH,
          spacing: ALBUM_ITEM_SPACING,
          maxHeight: INSTANT_VIEW_MEDIA_MAX_HEIGHT,
          // the items are blocks of the page, not messages: the chat's selection and context menu read a mid off a `grouped-item`, and these have none
          noGroupedItem: true
        });
        ref.classList.toggle(styles.CollageStacked, stacked);
        _onMediaResult(ref, width, height, props.paddings);
      });

      return (
        <>
          {ret}
          <CaptionC caption={block.caption} quote={quote} />
        </>
      );
    }
    default:
      return (
        <div class={classNames(styles.Padding, styles.Unsupported)}>
          Unsupported block: {block._}
        </div>
      );
  }
}

function richTextToString(text: RichText): string {
  if(!text) return '';
  switch(text._) {
    case 'textEmpty': return '';
    case 'textPlain': return text.text;
    case 'textConcat': return text.texts.map(richTextToString).join('');
    default: return richTextToString((text as Exclude<RichText, RichText.textConcat | RichText.textPlain | RichText.textEmpty> & {text: RichText}).text);
  }
}

function BlockLatex(props: {source: string}) {
  const context = useInstantViewContext();
  return (
    <Latex
      source={props.source}
      isBlock
      sourceRevision={() => context.sourceRevision}
      phase={() => context.phase}
      revealCoordinator={context.revealCoordinator}
      onTextLayout={context.onTextLayout}
    />
  );
}

function getInstantViewRichTextOptions(context: InstantViewContextValue, noLinks?: boolean) {
  let options = context.richTextOptions;
  if(noLinks) options = {...options, noLinks, onEntitiesDisabled: undefined};
  return {
    ...options,
    disabledEntities: getInstantViewDisabledEntities(options),
    customEmojiRenderer: context.customEmojiRenderer,
    richButtonCustomEmojiRenderer: (element: HTMLElement, middleware: Middleware) => {
      return createInlineButtonEmojiRenderer(context, element, middleware);
    }
  };
}

function CollapsableBlockquote(props: {collapsed?: boolean, class?: string, children: JSX.Element}) {
  const context = useContext(InstantViewContext);
  let ref!: HTMLQuoteElement;
  // read once: the class below has to carry `quote-like-collapsable` itself, as Solid applies the class binding after the ref and would wipe a class the ref added
  const collapsed = !!props.collapsed;

  const onClick = (e: MouseEvent) => {
    // * in a message the chat folds it (ChatBubbles.onBubblesClick), on the press a touch screen clicks with
    if(!collapsed || context?.chat) return;
    onQuoteClick(e, ref);
  };

  return (
    <blockquote
      ref={ref}
      class={classNames(
        'quote-like',
        'quote-like-border',
        'quote-like-icon',
        collapsed && 'quote-like-collapsable',
        styles.Blockquote,
        props.class
      )}
      onClick={onClick}
    >
      {collapsed ? (
        <div
          ref={(content) => {
            onCleanup(makeQuoteCollapsable(ref, content));
            if(Modes.a11y) onCleanup(keepFoldCutControlsInert(ref));
          }}
        >
          {props.children}
        </div>
      ) : props.children}
    </blockquote>
  );
}

function isPageButtonDisabled(context: InstantViewContextValue, button: RichPageButton) {
  return (!context.chat && !CHATLESS_BUTTON_TYPES.has(button.type._)) ||
    button.type._ === 'inlineButtonTypeDisabled' ||
    !!getInstantViewDisabledEntities(context.richTextOptions)?.has('messageEntityRichButton');
}

/** The actions pull in half the popups, so they come with the first click, not with the page. */
async function activatePageButton(
  context: InstantViewContextValue,
  button: RichPageButton,
  element: HTMLElement,
  event: MouseEvent
) {
  const {getRichPageButtonHandler} = await import('@components/wrappers/keyboardButton');
  if(!context.isAlive() || !element.isConnected) return;
  const handler = getRichPageButtonHandler({
    button,
    label: richTextToString(button.text),
    chat: context.chat,
    message: context.message
  });
  if(!handler || handler.unavailable) return;
  handler.refCallbacks.forEach((callback) => callback(element));
  handler.onClick?.(event);
}

function getRichPageButtonClasses(button: RichPageButton) {
  return getPageButtonClasses(getButtonBackground(button.style), button.text);
}

function getPageButtonTextColor(context: InstantViewContextValue, background?: ButtonBackground) {
  switch(background) {
    case 'primary': return 'white';
    case 'success': return 'green-color';
    case 'danger': return 'danger-color';
  }

  // the side is the bubble's, not `out`'s: a channel's own post is drawn incoming; names resolve on the root, where primary is the page's
  if(!context.chat) return 'primary-color';
  return context.message && context.chat.isOutMessage(context.message) ? 'message-out-primary-color' : 'primary-text-color';
}

/** A canvas is a compositor layer, which the compositor visits at every change on screen: thousands of buttons with a canvas each hold the tab for seconds. The buttons of all pages in the tab share this many; the emoji of the rest are drawn on the text's canvas. */
const MAX_BUTTON_EMOJI_CANVASES = 200;
let buttonEmojiCanvases = 0;

function takeButtonEmojiCanvas(middleware: Middleware) {
  if(!middleware || buttonEmojiCanvases >= MAX_BUTTON_EMOJI_CANVASES) return false;
  ++buttonEmojiCanvases;
  middleware.onDestroy(() => --buttonEmojiCanvases);
  return true;
}

function createInlineButtonEmojiRenderer(
  context: InstantViewContextValue,
  element: HTMLElement,
  middleware: Middleware
) {
  const button = getRichTextButton(element);
  // * a link's emoji are the text's, as in any other link
  if(!button || isRichTextButtonLink(button)) return;
  const textColor = getPageButtonTextColor(context, getButtonBackground(button.style));
  if(textColor === context.customEmojiRenderer.textColor() && !isPageButtonDisabled(context, button)) return;
  if(!takeButtonEmojiCanvas(middleware)) return;
  const renderer = CustomEmojiRendererElement.create({textColor, middleware, renderNonSticker: true});
  element.prepend(renderer);
  return renderer;
}

function PageButtonRow(props: {block: PageBlock.pageBlockButtonRow}) {
  return (
    <div class={classNames(styles.Padding, ...getPageButtonRowClasses(getPageButtonRowAlign(props.block)))}>
      <For each={props.block.buttons}>
        {(button) => <PageButtonView button={button} />}
      </For>
    </div>
  );
}

// a bot edits buttons in place (a row keeps its buttons, a button its object): every part follows the button as it is now
function PageButtonView(props: {button: PageButton}) {
  const context = useInstantViewContext();
  const blockEmojiRenderer = useContext(BlockEmojiRendererContext);
  const disabled = createMemo(() => isPageButtonDisabled(context, props.button));
  const anchor = createMemo(() => {
    const {type} = props.button;
    return !disabled() && type._ === 'inlineButtonTypeUrl' ? createUrlButtonAnchor(type.url) : undefined;
  });
  const icon = createMemo(() => getPageButtonIcon(props.button.type));
  const textColor = createMemo(() => getPageButtonTextColor(context, getButtonBackground(props.button.style)));

  const middleware = createMiddleware().get();
  let label: HTMLElement, emojiRenderer: CustomEmojiRendererElement, element: HTMLElement;
  const getEmojiRenderer = () => {
    if(!emojiRenderer) {
      if(!takeButtonEmojiCanvas(middleware)) return blockEmojiRenderer?.() || context.customEmojiRenderer;
      emojiRenderer = CustomEmojiRendererElement.create({textColor: untrack(textColor), middleware, renderNonSticker: true});
      label.prepend(emojiRenderer);
    }

    return emojiRenderer;
  };
  createEffect(on(textColor, (color) => emojiRenderer?.setTextColor(color), {defer: true}));
  createEffect(() => {
    const link = anchor();
    if(link && element) copyUrlButtonAnchor(link, element);
  });

  return (
    <Dynamic
      component={anchor() ? 'a' : 'button'}
      ref={(_element: HTMLElement) => {
        element = _element;
        ripple(element);
      }}
      class={classNames(
        ...getRichPageButtonClasses(props.button),
        'rp',
        'rp-overflow',
        icon()?.buttonClass,
        disabled() && styles.PageButtonDisabled,
        anchor()?.className
      )}
      disabled={!anchor() ? disabled() : undefined}
      aria-disabled={disabled() || undefined}
      onClick={(e: MouseEvent) => {
        if(anchor()) return;
        cancelEvent(e);
        if(!disabled()) void activatePageButton(context, props.button, e.currentTarget as HTMLElement, e);
      }}
    >
      <span
        ref={(_label) => {
          label = _label;
          if(emojiRenderer) _label.prepend(emojiRenderer);
        }}
        class={styles.PageButtonLabel}
      >
        {/* a label holds no link of its own: the button takes the press, and its one line, cut where the button ends,
            would not show where such a link goes - a bot keyboard's label has none either */}
        <RichTextRenderer text={props.button.text} customEmojiRenderer={getEmojiRenderer} noLinks />
      </span>
      <Show when={icon()}>
        {(icon) => <IconTsx icon={icon().icon} class={classNames(...icon().iconClasses)} />}
      </Show>
    </Dynamic>
  );
}

function wireInlinePageButtons(context: InstantViewContextValue, fragment: DocumentFragment) {
  fragment.querySelectorAll<HTMLElement>(RICH_TEXT_BUTTON_SELECTOR).forEach((element) => {
    const button = getRichTextButton(element);
    if(!button) return;
    const disabled = isPageButtonDisabled(context, button);
    // * the label holds no link of its own (a URL, an email, a mention…): the button takes the press, Tab and Enter, as a
    // * row's button's label has none either. What it reads keeps its direction
    const link = button.type._ === 'inlineButtonTypeUrl' ? element.querySelector<HTMLAnchorElement>('.anchor-url') : undefined;
    element.querySelectorAll('a').forEach((anchor) => {
      if(anchor === link) return;
      const text = document.createElement('span');
      if(anchor.dir) text.dir = anchor.dir;
      text.append(...anchor.childNodes);
      anchor.replaceWith(text);
    });

    const isText = isRichTextButtonLink(button);
    if(isText) {
      element.classList.add(styles.PageButtonText);
      // * what the label shows (a date, an email, a phone) takes no press of its own, as in a pill: the button takes it,
      // * or nothing for one that cannot be pressed
      const label = document.createElement('span');
      label.className = styles.PageButtonTextLabel;
      label.append(...element.childNodes);
      element.append(label);
      // * one that cannot be pressed is its label alone, as tdesktop draws it
      if(disabled) {
        element.removeAttribute('role');
        return;
      }

      element.classList.add(styles.PageButtonTextLink);
      element.setAttribute(TEXT_LINK_ATTRIBUTE, '');
    } else {
      element.classList.add(
        ...getRichPageButtonClasses(button).filter((className): className is string => !!className),
        styles.PageButtonInline,
        ...(disabled ? [styles.PageButtonDisabled] : [])
      );
      link?.classList.add(RICH_BUTTON_LINK_CLASS);
      if(disabled) {
        element.setAttribute('aria-disabled', 'true');
        return;
      }

      element.classList.add('rp-overflow');
      ripple(element);
    }

    if(Modes.a11y && button.type._ !== 'inlineButtonTypeUrl') {
      element.tabIndex = 0;
    }

    attachClickEvent(element, (e) => {
      if(e.target && findUpAnchorWithin(e.target, element)) return;
      // * a pointer's press that ends a selection of a link-styled one's text selects, as on a text link
      if(isText && !isKeyboardClick(e) && !isSelectionEmpty(element.ownerDocument.getSelection(), element)) return;
      cancelEvent(e);
      if(link) link.click();
      else void activatePageButton(context, button, element, e);
    }, {pressOnClick: isText});
  });
}

function RichTextRenderer(props: {
  text: RichText,
  customEmojiRenderer?: () => CustomEmojiRendererElement,
  quote?: () => string,
  noLinks?: boolean
}) {
  const context = useInstantViewContext();
  const blockEmojiRenderer = useContext(BlockEmojiRendererContext);
  const value = createMemo(() => {
    return wrapTelegramRichText(
      props.text,
      {webPageId: context.webPageId, url: context.page.url, anchorPrefix: context.anchorPrefix, displayTextDiff: context.displayTextDiff}
    );
  });
  const hasInlineMath = createMemo(() => value().text.includes('\x02'));
  const needsPostprocessing = createMemo(() => {
    const wrapped = value();
    return hasInlineMath() || wrapped.entities?.some((entity) => (
      entity._ === 'messageEntityAnchor' ||
      entity._ === 'messageEntityUrl' ||
      entity._ === 'messageEntityTextUrl' ||
      entity._ === 'messageEntityRichButton'
    ));
  });
  const hasCustomEmoji = createMemo(() => !!value().entities?.some((entity) => entity._ === 'messageEntityCustomEmoji'));
  const richTextOptions = createMemo(() => {
    const customEmojiRenderer = hasCustomEmoji() && (props.customEmojiRenderer || blockEmojiRenderer)?.();
    return {
      ...getInstantViewRichTextOptions(context, props.noLinks),
      ...(customEmojiRenderer && {customEmojiRenderer})
    };
  });
  const effectivePhase = createMemo(() => (
    context.revealCoordinator?.phase() ?? context.phase
  ));
  let textElement: HTMLElement;

  const processFragment = (
    fragment: DocumentFragment,
    middleware: Middleware,
    typesetMath: boolean
  ) => {
    fragment.querySelectorAll('[onclick="tg_iv(this)"]').forEach((el) => {
      el.classList.add(styles.Anchor);
    });
    wireInlinePageButtons(context, fragment);
    // `#x` links come wrapped as masked with an alert, meaningless for a same-page scroll: strip it so the IV onClick can scrollToAnchor
    fragment.querySelectorAll<HTMLAnchorElement>('a.anchor-url[onclick="showMaskedAlert(this)"]').forEach((el) => {
      if(getFragmentOfHref(el.getAttribute('href') || '')) {
        el.removeAttribute('onclick');
      }
    });
    // a formula typeset after the text's resources were ready (it waited for the page's formula budget) lays it out
    // again
    return hydrateInlineMath(fragment, middleware, typesetMath, () => middleware() && context.onTextLayout?.({
      element: textElement,
      sourceRevision: context.sourceRevision,
      phase: untrack(effectivePhase),
      reason: 'resources-ready',
      renderMode: 'replace'
    }));
  };
  const processFinalFragment = (fragment: DocumentFragment, middleware: Middleware) => (
    processFragment(fragment, middleware, true)
  );
  const processStreamingFragment = (fragment: DocumentFragment, middleware: Middleware) => (
    processFragment(fragment, middleware, false)
  );
  const selectedProcessFragment = createMemo(() => {
    if(!needsPostprocessing()) return;
    return hasInlineMath() && effectivePhase() !== 'final' ?
      processStreamingFragment :
      processFinalFragment;
  });

  return (
    <SolidInlineText
      value={value}
      sourceRevision={() => context.sourceRevision}
      phase={() => context.phase}
      revealCoordinator={context.revealCoordinator}
      richTextOptions={richTextOptions}
      processFragment={selectedProcessFragment()}
      processFragmentMode="chunk"
      onLayout={context.onTextLayout}
      onElement={(element) => {
        textElement = element;
        const getQuote = props.quote;
        if(getQuote) setRichQuoteSource(element, () => (props.quote ?? getQuote)());
      }}
    />
  );
}

function PreformattedCode(props: {text: RichText, language: string, quote?: () => string}) {
  const context = useInstantViewContext();
  const value = createMemo(() => {
    const code = richTextToString(props.text);
    return {
      _: 'textWithEntities' as const,
      text: code,
      entities: [{
        _: 'messageEntityPre' as const,
        offset: 0,
        length: code.length,
        language: props.language || ''
      }]
    };
  });

  const richTextOptions = createMemo(() => getInstantViewRichTextOptions(context));

  return (
    <SolidInlineText
      value={value}
      sourceRevision={() => context.sourceRevision}
      phase={() => context.phase}
      revealCoordinator={context.revealCoordinator}
      richTextOptions={richTextOptions}
      inline={false}
      class={classNames(styles.Padding, styles.PreformattedWrapper)}
      onLayout={context.onTextLayout}
      onElement={(element) => {
        const getQuote = props.quote;
        if(getQuote) setRichQuoteSource(element, () => (props.quote ?? getQuote)());
      }}
    />
  );
}
