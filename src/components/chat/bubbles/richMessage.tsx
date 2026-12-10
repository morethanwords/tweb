import {Show, createEffect, createMemo, createSignal, on, onCleanup} from 'solid-js';
import {Message, Page, RichMessage} from '@layer';
import {
  InstantViewBlocks,
  InstantViewBubbleEdges,
  InstantViewRichTextOptions,
  ReactiveInstantViewValue,
  TimeHostParagraph,
  hasInstantViewDisabledNavigation,
  readReactiveInstantViewValue
} from '@components/instantView';
import {instantViewStyles as styles} from '@components/instantViewFormatting';
import applyRichMessageChecklist from '@appManagers/utils/richMessage/toggleChecklist';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {getRichMessageBubbleEdges, isRichMessageFullWidth, isRichMessagePart, richMessageToPage} from '@lib/richMessage';
import {RichQuoteRest, setRichQuotePage} from '@components/chat/richQuoteSources';
import {reachesRichQuote} from '@lib/richQuote';
import cancelEvent from '@helpers/dom/cancelEvent';
import type Chat from '@components/chat/chat';
import changeBubble from '@components/chat/changeBubble';
import Modes from '@config/modes';
import {isFocusWithinOrLost, refocusIfLost} from '@helpers/dom/focusTrap';
import {I18nTsx} from '@helpers/solid/i18n';
import I18n, {LangPackKey} from '@lib/langPack';
import {
  MessageTextLayoutEvent,
  MessageTextPhase,
  MessageTextRevealCoordinator,
  MessageTextStreamingTail
} from '@components/chat/bubbleParts/solidMessageText';

export {isRichMessageTarget, isRichMessageButtonTarget, isRichMessageTableTarget} from '@components/chat/bubbles/richMessageTargets';

/**
 * How a rich message meets its bubble, for the bubble to lay out what is around it: whether it starts with
 * media (which stands under a header as a message's photo does), and where the message's time floats — at
 * the end of its last paragraph (`timeSlot`, and the text it is placed by), over the media it ends with
 * (`timeOverMedia`: as over a photo with no caption), or nowhere of the page's
 */
export type RichMessageBubbleLayout = {
  mediaFirst: boolean,
  // * it takes the whole width there is (a table, a wide block): on a phone the bubble does too
  fullWidth?: boolean,
  timeSlot?: HTMLElement,
  timeText?: string,
  timeOverMedia?: boolean
};

export function RichMessageBubble(props: {
  message: ReactiveInstantViewValue<Message.message>,
  // the chat the bubble is in: the page's buttons act through it
  chat?: Chat,
  richMessage: ReactiveInstantViewValue<RichMessage>,
  page: ReactiveInstantViewValue<Page.page>,
  sourceRevision?: ReactiveInstantViewValue<number>,
  checklistsDisabled?: ReactiveInstantViewValue<boolean>,
  phase?: ReactiveInstantViewValue<MessageTextPhase>,
  streaming?: ReactiveInstantViewValue<boolean>,
  richTextOptions?: ReactiveInstantViewValue<InstantViewRichTextOptions>,
  revealCoordinator?: MessageTextRevealCoordinator,
  onTextLayout?: (event: MessageTextLayoutEvent) => void,
  onBubbleLayout?: (layout: RichMessageBubbleLayout) => void,
  scrollToElement?: (element: HTMLElement) => void
}) {
  const {rootScope} = useHotReloadGuard();
  const [loading, setLoading] = createSignal(false);
  const [optimisticRichMessage, setOptimisticRichMessage] = createSignal<RichMessage>();
  const [canEditChecklists, setCanEditChecklists] = createSignal(false);
  let editabilityToken = 0;
  const [fullPage, setFullPage] = createSignal<{key: string, page: Page.page}>();
  let fullPageRequest: {key: string, promise: Promise<Page.page | undefined>};
  let requestGeneration = 0;
  let layoutGeneration = 0;
  let disposed = false;
  const message = () => readReactiveInstantViewValue(props.message);
  const richMessage = () => readReactiveInstantViewValue(props.richMessage);
  const page = () => readReactiveInstantViewValue(props.page);
  const sourceRevision = () => props.sourceRevision === undefined ? 0 : readReactiveInstantViewValue(props.sourceRevision);
  const fullPageKey = () => `${message().peerId}:${message().mid}:${sourceRevision()}`;
  const phase = (): MessageTextPhase => props.phase === undefined ?
    (props.streaming !== undefined && readReactiveInstantViewValue(props.streaming) ? 'streaming' : 'final') :
    readReactiveInstantViewValue(props.phase);
  const streaming = () => phase() !== 'final';
  const navigationDisabled = () => !!(
    props.richTextOptions &&
    hasInstantViewDisabledNavigation(readReactiveInstantViewValue(props.richTextOptions))
  );
  let element: HTMLDivElement;

  createEffect(() => {
    props.revealCoordinator?.showTail();
    const revision = sourceRevision();
    const currentPhase = phase();
    const generation = ++layoutGeneration;
    queueMicrotask(() => {
      if(disposed || generation !== layoutGeneration || !element) return;
      props.onTextLayout?.({
        element,
        sourceRevision: revision,
        phase: currentPhase,
        reason: 'decoration',
        renderMode: 'none'
      });
    });
  });


  onCleanup(() => {
    disposed = true;
    ++requestGeneration;
    ++layoutGeneration;
    ++editabilityToken;
    fullPageRequest = undefined;
  });

  // * a jump to an anchor of the rest of a part, asked for before the rest was shown: made once it is (`onMissingAnchor`)
  let pendingAnchorJump: () => void;

  // * once the whole message is shown, its text put in, and the focus still nowhere (none taken meanwhile): where the
  // * part ended, the first block it did not have (but an anchor, which shows nothing; else the message), so that Tab
  // * goes on from there and not from the message's start; made focusable for this alone if it is not
  const focusOpened = (from: number) => {
    const doc = element.ownerDocument;
    if(!element.isConnected || (doc.activeElement && doc.activeElement !== doc.body)) return;
    const blocks = element.querySelector(`.${styles.InstantViewContent}`);
    let block = from !== -1 ? blocks?.children[from] : undefined;
    while(block?.classList.contains(styles.Anchor)) block = block.nextElementSibling;
    const target = (block as HTMLElement) || element;
    if(target.tabIndex < 0 && !target.hasAttribute('tabindex')) {
      target.tabIndex = -1;
      target.addEventListener('blur', () => target.removeAttribute('tabindex'), {once: true});
    }

    refocusIfLost(target);
  };

  // * the rest of a part is asked for only when "Read more" is pressed, as the other apps do, and opens in the bubble;
  // * or for a jump to a reply's quote in it, shown once the jump's scroll (`after`) is over. Whether it was shown
  const loadFullPage = async(after?: Promise<unknown>): Promise<boolean> => {
    const canShow = () => !streaming() && !navigationDisabled();
    if(!canShow()) return false;

    const mid = message().mid;
    const key = fullPageKey();
    const generation = requestGeneration;
    const isShown = () => fullPage()?.key === key;
    if(isShown()) return true;

    const isSameRequest = () => !disposed && generation === requestGeneration && fullPageKey() === key;

    // * the jump is what was asked for last: a link of the part's waiting for the rest is not followed after it
    if(after) pendingAnchorJump = undefined;
    setLoading(true);
    let request = fullPageRequest, swapping = false, shown: Promise<boolean>;
    try {
      if(request?.key !== key) {
        request = fullPageRequest = {
          key,
          promise: rootScope.managers.appMessagesManager.getRichMessage(message().peerId, mid)
          .then((richMessage) => richMessage && richMessageToPage(richMessage))
        };
      }
      const [loadedPage] = await Promise.all([request.promise, after]);
      if(loadedPage && isSameRequest() && canShow()) {
        // * the whole message takes the part's place as the chat changes its bubbles, and grows down from where it was
        // * pressed: what was read stays where it is, the rest comes below it (`changeBubble`). The part stays
        // * "Loading" till then
        // * what is done once the whole message is shown (the change made and shown to its end, its text put in)
        let opened: () => void;
        shown = changeBubble(element, () => {
          if(!isSameRequest()) return;
          if(canShow() && !isShown()) {
            // * with the a11y layer, a keyboard's place goes from the button, gone, to what it opened, not nowhere; a
            // * jump leaves the focus where it was
            const keepFocus = Modes.a11y && (after ? element.contains(element.ownerDocument.activeElement) : isFocusWithinOrLost(element));
            // * where the part ended, by what it rendered (a block may render more than one element: media and its caption)
            const line = moreTimeSlot()?.parentElement;
            const from = line ? Array.prototype.indexOf.call(line.parentElement.children, line) : -1;
            setFullPage({key, page: loadedPage});
            opened = () => {
              const jump = pendingAnchorJump;
              pendingAnchorJump = undefined;
              // * a link followed once it is shown is given back the focus it had (`onMissingAnchor`), as one followed
              // * at once keeps it; else it goes to where the part ended
              if(jump) jump();
              else if(keepFocus) focusOpened(from);
            };
          }
          setLoading(false);
        }, {downward: true}).then(() => {
          if(!isSameRequest()) return false;
          opened?.();
          return isShown();
        });
        swapping = true;
      }
    } catch(err) {
      // Drop the rejected promise so the next click retries the fetch (the manager also clears its
      // own cache on error) instead of the button staying permanently stuck; swallowing it here also
      // avoids an unhandled promise rejection.
      if(!disposed && generation === requestGeneration && fullPageRequest === request) {
        fullPageRequest = undefined;
      }
    } finally {
      if(!swapping && isSameRequest()) {
        setLoading(false);
        // * nothing came: a jump asked for goes with it, not to a later "Read more"
        pendingAnchorJump = undefined;
      }
    }

    return shown ?? false;
  };

  const displayedPage = () => fullPage()?.page || (optimisticRichMessage() ?
    richMessageToPage(optimisticRichMessage()) : page());
  const moreShown = () => !streaming() && isRichMessagePart(richMessage()) && !fullPage();
  const moreKey = (): LangPackKey => loading() ? 'Loading' : 'Chat.Message.Ad.ReadMore';
  // * where the time floats on the "Read more" line
  const [moreTimeSlot, setMoreTimeSlot] = createSignal<HTMLElement>();

  // * the time takes the last paragraph's line, or the last media's corner, only when nothing of the page is drawn
  // * after it: not the button that reads the rest of a part, nor an answer still being streamed or revealed
  const edges = createMemo(() => {
    const edges = getRichMessageBubbleEdges(displayedPage().blocks);
    if((edges.lastParagraph !== -1 || edges.lastMedia !== -1) && (streaming() || moreShown() || props.revealCoordinator?.showTail())) {
      edges.lastParagraph = -1;
      edges.lastParagraphText = undefined;
      edges.lastMedia = -1;
    }
    return edges;
  }, undefined, {equals: (a, b) => a.firstMedia === b.firstMedia &&
    a.firstText === b.firstText &&
    a.lastMedia === b.lastMedia &&
    a.lastParagraph === b.lastParagraph &&
    a.lastParagraphText === b.lastParagraphText});
  const isFullWidth = createMemo(() => isRichMessageFullWidth(displayedPage().blocks));
  const [timeSlot, setTimeSlot] = createSignal<{index: number, slot: HTMLElement}>();
  const bubbleEdges: InstantViewBubbleEdges = {
    edges,
    setTimeSlot: (index, slot) => setTimeSlot({index, slot}),
    releaseTimeSlot: (slot) => {
      if(timeSlot()?.slot === slot) setTimeSlot(undefined);
    }
  };

  if(props.onBubbleLayout) {
    let reported: RichMessageBubbleLayout;
    const report = (layout: RichMessageBubbleLayout) => {
      if(
        reported?.mediaFirst === layout.mediaFirst &&
        reported.fullWidth === layout.fullWidth &&
        reported.timeSlot === layout.timeSlot &&
        reported.timeText === layout.timeText &&
        reported.timeOverMedia === layout.timeOverMedia
      ) return;
      props.onBubbleLayout(reported = layout);
    };
    createEffect(() => {
      const {firstMedia, lastMedia, lastParagraph, lastParagraphText} = edges();
      const slot = timeSlot();
      const hasSlot = lastParagraph !== -1 && slot?.index === lastParagraph;
      // * a part's time is at the end of its "Read more" line, which is the last of it, placed by the line's words: in
      // * the language the app is in, which a switch of direction changes too
      const moreSlot = moreShown() && moreTimeSlot();
      I18n.isRTL();
      const moreText = moreSlot ? I18n.format(moreKey(), true) : undefined;
      report({
        mediaFirst: firstMedia !== -1,
        fullWidth: isFullWidth(),
        timeSlot: moreSlot || (hasSlot ? slot.slot : undefined),
        timeText: moreSlot ? moreText : hasSlot ? lastParagraphText : undefined,
        timeOverMedia: lastMedia !== -1
      });
    });
    // * gone (a translation shown as text instead): the time goes back to where the bubble keeps it
    onCleanup(() => report({mediaFirst: false}));
  }

  const checklistsDisabled = () => props.checklistsDisabled !== undefined && readReactiveInstantViewValue(props.checklistsDisabled);
  const checklistsInteractive = () => canEditChecklists() && !checklistsDisabled() &&
    !streaming() && !isRichMessagePart(richMessage()) && !fullPage();

  createEffect(() => {
    const currentMessage = message();
    const token = ++editabilityToken;
    setCanEditChecklists(false);
    if(streaming() || checklistsDisabled() || isRichMessagePart(richMessage())) return;
    void rootScope.managers.appMessagesManager.canEditMessage(currentMessage, 'text').then((canEdit) => {
      if(!disposed && token === editabilityToken) setCanEditChecklists(canEdit);
    }, () => {});
  });

  const onChecklistToggle = (path: number[], checked: boolean) => {
    if(!checklistsInteractive()) return;
    const source = richMessage();
    const previous = optimisticRichMessage() || source;
    const updated = applyRichMessageChecklist(previous, path, checked);
    if(!updated) return;
    setOptimisticRichMessage(updated);
    const generation = requestGeneration;
    const rollback = () => {
      if(!disposed && generation === requestGeneration && optimisticRichMessage() === updated) {
        setOptimisticRichMessage(previous === source ? undefined : previous);
      }
    };
    void rootScope.managers.appMessagesManager.toggleRichMessageChecklist({
      peerId: message().peerId,
      mid: message().mid,
      path,
      checked,
      scheduled: !!message().pFlags?.is_scheduled
    }).then((accepted) => {
      if(!accepted) rollback();
    }, rollback);
  };

  createEffect(on([fullPageKey, richMessage, navigationDisabled], ([key, source, blocked], previous) => {
    if(previous && (key !== previous[0] || source !== previous[1] || blocked !== previous[2])) {
      ++requestGeneration;
      fullPageRequest = undefined;
      pendingAnchorJump = undefined;
      setFullPage(undefined);
      setOptimisticRichMessage(undefined);
      setLoading(false);
    }
  }));

  const openFull = (e: MouseEvent) => {
    cancelEvent(e);
    if(!loading()) void loadFullPage();
  };

  return (
    <div
      ref={(div) => {
        element = div;
        // * a quote is of what is shown: the whole message once it is loaded for a part. A jump to a reply's quote that
        // * the part does not show opens the rest, as iOS does
        const rest: RichQuoteRest = {
          holds: (text, offset) => !reachesRichQuote(displayedPage().blocks, text, offset),
          open: loadFullPage
        };
        setRichQuotePage(div, () => displayedPage().blocks, () => moreShown() && !navigationDisabled() ? rest : undefined);
        // * any link pressed since (one whose handler keeps the click to itself too) drops a jump waiting for the rest
        // * of the part; the one pressed now asks for its own (`onMissingAnchor`)
        div.addEventListener('click', (e) => {
          if((e.target as Element).closest?.('a')) pendingAnchorJump = undefined;
        }, {capture: true});
      }}
      class={styles.RichMessageWrapper}
      classList={{
        [styles.RichMessageWrapperFull]: isFullWidth(),
        [styles.RichMessageWrapperTextFirst]: edges().firstText !== -1,
        [styles.RichMessageWrapperMediaFirst]: edges().firstMedia !== -1,
        [styles.RichMessageWrapperMediaLast]: edges().lastMedia !== -1
      }}
    >
      <InstantViewBlocks
        webPageId={() => message().mid}
        page={displayedPage}
        chat={props.chat}
        message={message}
        onChecklistToggle={checklistsInteractive() ? onChecklistToggle : undefined}
        bubbleEdges={props.onBubbleLayout ? bubbleEdges : undefined}
        sourceRevision={props.sourceRevision}
        phase={phase}
        richTextOptions={props.richTextOptions}
        revealCoordinator={props.revealCoordinator}
        onTextLayout={props.onTextLayout}
        afterBlocks={<>
          <Show when={props.revealCoordinator?.showTail()}>
            <MessageTextStreamingTail />
          </Show>
          {/* the next line of the text, as the other apps draw it, the bubble's time at its end */}
          <Show when={moreShown()}>
            {/* the app's words, not the page's: they run the way the app does, and the time shares their line as it
            does a message's own text's (a page right to left in an app left to right would have it before them) */}
            <TimeHostParagraph timeHost timeSlot={setMoreTimeSlot} dir={I18n.isRTL() ? 'rtl' : 'ltr'}>
              <button
                type="button"
                class={styles.RichMessageMore}
                // * pressed and hovered as a link in text is (linkPress)
                data-text-link
                // * loading, it keeps the focus: one disabled would drop it
                disabled={navigationDisabled()}
                aria-disabled={loading() || navigationDisabled()}
                aria-busy={loading()}
                onClick={openFull}
              >
                <I18nTsx key={moreKey()} />
              </button>
            </TimeHostParagraph>
          </Show>
        </>}
        openNewPage={(url) => {
          hotReloadGuard.openInstantViewInAppBrowser({
            cachedPage: url,
            HotReloadGuardProvider: SolidJSHotReloadGuardProvider
          });
        }}
        collapse={() => {}}
        scrollToElement={props.scrollToElement}
        // * a link to what the part does not show (a contents, a footnote) opens the rest, then goes there - unless
        // * another link is followed meanwhile (no `retry`)
        onMissingAnchor={(retry) => {
          pendingAnchorJump = moreShown() ? retry : undefined;
          if(pendingAnchorJump && !loading()) void loadFullPage();
        }}
        class={styles.RichMessage}
        paddings={0}
      />
    </div>
  );
}
