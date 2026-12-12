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

export type RichMessageBubbleLayout = {
  mediaFirst: boolean,
  fullWidth?: boolean,
  timeSlot?: HTMLElement,
  timeText?: string,
  timeOverMedia?: boolean
};

export function RichMessageBubble(props: {
  message: ReactiveInstantViewValue<Message.message>,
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

  let pendingAnchorJump: () => void;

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

  const loadFullPage = async(after?: Promise<unknown>): Promise<boolean> => {
    const canShow = () => !streaming() && !navigationDisabled();
    if(!canShow()) return false;

    const mid = message().mid;
    const key = fullPageKey();
    const generation = requestGeneration;
    const isShown = () => fullPage()?.key === key;
    if(isShown()) return true;

    const isSameRequest = () => !disposed && generation === requestGeneration && fullPageKey() === key;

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
        let opened: () => void;
        shown = changeBubble(element, () => {
          if(!isSameRequest()) return;
          if(canShow() && !isShown()) {
            const keepFocus = Modes.a11y && (after ? element.contains(element.ownerDocument.activeElement) : isFocusWithinOrLost(element));
            // Count rendered elements to find the focus boundary because one block can render several elements, such as media and its caption.
            const line = moreTimeSlot()?.parentElement;
            const from = line ? Array.prototype.indexOf.call(line.parentElement.children, line) : -1;
            setFullPage({key, page: loadedPage});
            opened = () => {
              const jump = pendingAnchorJump;
              pendingAnchorJump = undefined;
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
      // drop the rejected request so the next click retries
      if(!disposed && generation === requestGeneration && fullPageRequest === request) {
        fullPageRequest = undefined;
      }
    } finally {
      if(!swapping && isSameRequest()) {
        setLoading(false);
        pendingAnchorJump = undefined;
      }
    }

    return shown ?? false;
  };

  const displayedPage = () => fullPage()?.page || (optimisticRichMessage() ?
    richMessageToPage(optimisticRichMessage()) : page());
  const moreShown = () => !streaming() && isRichMessagePart(richMessage()) && !fullPage();
  const moreKey = (): LangPackKey => loading() ? 'Loading' : 'Chat.Message.Ad.ReadMore';
  const [moreTimeSlot, setMoreTimeSlot] = createSignal<HTMLElement>();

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
      const moreSlot = moreShown() && moreTimeSlot();
      // I18n.isRTL() subscribes to a direction switch, which changes the line's words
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
        // a quote the part does not show opens the rest, as iOS does
        const rest: RichQuoteRest = {
          holds: (text, offset) => !reachesRichQuote(displayedPage().blocks, text, offset),
          open: loadFullPage
        };
        setRichQuotePage(div, () => displayedPage().blocks, () => moreShown() && !navigationDisabled() ? rest : undefined);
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
          <Show when={moreShown()}>
            {/* the app's words, not the page's: they run in the app's direction */}
            <TimeHostParagraph timeHost timeSlot={setMoreTimeSlot} dir={I18n.isRTL() ? 'rtl' : 'ltr'}>
              <button
                type="button"
                class={styles.RichMessageMore}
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
