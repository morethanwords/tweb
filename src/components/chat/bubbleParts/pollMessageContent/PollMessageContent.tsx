import isLocalMessage from '@appManagers/utils/messages/isLocalMessage';
import {AnimationItemGroup} from '@components/animationIntersector';
import {AppMediaViewerStaticTargetType} from '@components/mediaViewer/static';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import InputField from '@components/inputField';
import type LazyLoadQueue from '@components/lazyLoadQueue';
import type ChatSelection from '@components/chat/selection';
import {useCreatePollLimits} from '@components/popups/createPoll/useCreatePollLimits';
import {RemainingTime} from '@components/remainingTime';
import ripple from '@components/ripple';
import Space from '@components/space';
import refuseScheduledAction from '@components/chat/refuseScheduledAction';
import {toastNew} from '@components/toast';
import PhotoTsx from '@components/wrappers/photoTsx';
import VideoTsx from '@components/wrappers/videoTsx';
import Modes from '@config/modes';
import lastItem from '@helpers/array/lastItem';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import {keepMe} from '@helpers/keepMe';
import mediaSizes from '@helpers/mediaSizes';
import {attachHotClassName} from '@helpers/solid/classname';
import createMiddleware from '@helpers/solid/createMiddleware';
import {I18nTsx} from '@helpers/solid/i18n';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {wrapAsyncClickHandler} from '@helpers/wrapAsyncClickHandler';
import type {ChatAutoDownloadSettings} from '@hooks/useAutoDownloadSettings';
import {Chat, Document, Message, MessageMedia, Photo, Poll, PollAnswer, PollResults} from '@layer';
import {ChatRights} from '@lib/appManagers/appChatsManager';
import {PollUploadingFileNames} from '@lib/appManagers/appPollsManager';
import hasUnreadPollVotes from '@appManagers/utils/messages/hasUnreadPollVotes';
import {
  getActivePollVoteRestriction,
  getPollVotePrecheckRestriction,
  getPollVoteRestrictionPeerId,
  isExpiringPollVoteRestriction,
  isPollVoteRestrictionActive,
  isRegularPollMessage,
  POLL_VOTE_RESTRICTION_EXPIRY,
  PollVoteRestriction,
  PollVoteRestrictionState
} from '@appManagers/utils/polls/pollVoteRestriction';
import {sliceTextWithEntities} from '@lib/richTextProcessor/sliceTextWithEntities';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {useAppConfig} from '@stores/appState';
import {usePeer} from '@stores/peers';
import {batch, createComputed, createEffect, createMemo, createSelector, createSignal, createUniqueId, For, Match, on, onCleanup, Show, Switch, untrack} from 'solid-js';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';
import {createStore, reconcile, unwrap} from 'solid-js/store';
import {Transition, TransitionGroup} from 'solid-transition-group';
import {AddOption} from './AddOption';
import {getAnswers, moveFocusBetweenAnswers} from './answerFocus';
import {PollMessageContentPropsContext} from './context';
import {AutoStartedConfetti, AvatarGroup, Explanation, GeoPreview, PollType, PollVotes} from './parts';
import {PollOption} from './PollOption';
import {
  getPollVoteRestrictionDisplayState,
  getPollVoteRestrictionText
} from './pollVoteRestriction';
import {PollWebPageMedia} from './PollWebPageMedia';
import styles from './styles.module.scss';
import {usePollDerivedProps} from './usePollDerivedProps';
import {usePollMutations} from './usePollMutations';
import {usePollOptionsStore} from './usePollOptionsStore';
import {attachSpoilerOverlay, dataPollViewerIdx, hasSelectedCorrectAnswers, NewOptionValues} from './utils';


keepMe(ripple);
keepMe(dataPollViewerIdx);

export type PollMessageContentProps = {
  element: HTMLElement;
  isOutgoing?: boolean;
  isRegularSurface: boolean;
  poll: Poll;
  peerId: PeerId;
  message: Message.message;
  results: PollResults;
  media: MessageMedia.messageMediaPoll;
  autoDownload?: ChatAutoDownloadSettings;
  lazyLoadQueue?: false | LazyLoadQueue;
  animationGroup?: AnimationItemGroup;
  canSend: (rights: ChatRights) => Promise<boolean>;
  loadPromises: Promise<any>[];
  controls: Partial<PollMessageContentControls>;
  uploadingFileNames?: PollUploadingFileNames;
  onUnreadVotes?: () => void;
  selection?: ChatSelection;
};

export type PollMessageContentControls = {
  openMediaViewer: (idx: number) => void;
  /** The description's, the explanation's or an answer's media `openMediaViewer(idx)` shows. */
  getMedia?: (idx: number) => AppMediaViewerStaticTargetType['media'];
  highlightAnswer: (idx?: number | null) => void;
  highlightAnswerWithTimeout: (idx: number, timeout: number) => void;
};

type MediaViewerPayloadIndexes = {
  description?: number;
  explanation?: number;
  options: Map<number, number>;
};

export const PollMessageContent =
  (props: PollMessageContentProps) => {
    attachHotClassName(props.element, styles.container);

    createEffect(() => {
      if(props.isOutgoing) {
        props.element.classList.add(styles.outgoing);
        onCleanup(() => {
          props.element.classList.remove(styles.outgoing);
        });
      }
    });

    const {rootScope, AppMediaViewerStatic, appSidebarRight, AppPollResultsTab, TranslatableMessageTsx, DocumentTsx} = useHotReloadGuard();
    const {maxOptionLength} = useCreatePollLimits();
    const middleware = createMiddleware().get();
    const questionId = createUniqueId();

    const [explanationToggled, setExplanationToggled] = createSignal(false);
    // Keep pending choices by option bytes because live deletions can shift their row indices.
    const [chosenOptions, setChosenOptions] = createSignal<Uint8Array[]>([]);
    const [canFooterBeClickable, setCanFooterBeClickable] = createSignal(false);
    const [isAddingNewOptionActive, setIsAddingNewOptionActive] = createSignal(false);
    const [newOption, setNewOption] = createStore<NewOptionValues>({
      text: '',
      entities: []
    });
    const [descriptionElement, setDescriptionElement] = createSignal<HTMLDivElement>();
    const [isConfettiActive, setIsConfettiActive] = createSignal(false);
    const [highlightedIndexes, setHighlightedIndexes] = createSignal<number[]>([]);
    const [slowHighlightedIndexes, setSlowHighlightedIndexes] = createSignal<number[]>([]);
    const [serverVoteRestriction, setServerVoteRestriction] = createSignal<PollVoteRestrictionState>();
    // * a radio group is one tab stop: the answer focused last, the first one before that (or once it is deleted)
    const [focusedOption, setFocusedOption] = createSignal<PollAnswer.pollAnswer>();

    let inputField: InputField | undefined;
    let answersElement!: HTMLDivElement;
    let footerElement!: HTMLDivElement;
    let voteRestrictionExpiryTimeout: number;
    const elementByIndexMap = new Map<number, HTMLElement>();

    const appConfig = useAppConfig();
    const restrictionPeerId = createMemo(() => getPollVoteRestrictionPeerId(props.message));
    const restrictionPeer = usePeer(restrictionPeerId);
    const restrictionPeerName = createMemo(() => {
      const peer = restrictionPeer();
      return peer && peer._ !== 'user' ? peer.title : undefined;
    });
    const isInRestrictionChat = createMemo(() => {
      const peerId = restrictionPeerId();
      if(!peerId?.isAnyChat()) return;

      const chat = restrictionPeer() as Exclude<Chat, Chat.chatEmpty>;
      if(!chat) return;
      if(
        chat._ === 'channelForbidden' ||
        chat._ === 'chatForbidden' ||
        chat._ === 'communityForbidden'
      ) return false;

      return !chat.pFlags.left && !(chat._ === 'chat' && chat.pFlags.deactivated);
    });
    const localVoteRestriction = createMemo(() => getPollVotePrecheckRestriction({
      subscribersOnly: !!props.poll.pFlags.subscribers_only,
      countriesIso2: props.poll.countries_iso2,
      isInChat: isInRestrictionChat(),
      phoneCountryIso2: appConfig.phone_country_iso2
    }));
    const knownVoteRestriction = createMemo(() => serverVoteRestriction()?.restriction || localVoteRestriction());
    const activeVoteRestriction = createMemo(() => getActivePollVoteRestriction({
      restriction: knownVoteRestriction(),
      hasVoted: !!props.poll.chosenIndexes?.length,
      closed: !!props.poll.pFlags.closed,
      creator: !!props.poll.pFlags.creator,
      isRegularMessage: isRegularPollMessage(props.message, props.isRegularSurface)
    }));

    const applyServerVoteRestriction = (state?: PollVoteRestrictionState) => {
      self.clearTimeout(voteRestrictionExpiryTimeout);
      state = isPollVoteRestrictionActive(state) ? state : undefined;
      setServerVoteRestriction(state);

      if(state && isExpiringPollVoteRestriction(state.restriction)) {
        voteRestrictionExpiryTimeout = self.setTimeout(
          () => setServerVoteRestriction(),
          Math.max(0, state.updatedAt + POLL_VOTE_RESTRICTION_EXPIRY - Date.now())
        );
      }
    };

    const onVoteRestriction = (restriction?: PollVoteRestriction) => {
      applyServerVoteRestriction(restriction ? {restriction, updatedAt: Date.now()} : undefined);
      if(restriction) {
        rootScope.managers.appPollsManager.setPollVoteRestriction(props.poll.id, restriction);
      }
    };

    const showVoteRestriction = (restriction: PollVoteRestriction) => {
      const {langPackKey, langPackArguments} = getPollVoteRestrictionText(
        props.poll,
        restriction,
        restrictionPeerName()
      );
      toastNew({langPackKey, langPackArguments, duration: 5000});
    };

    let cleaned = false;
    rootScope.managers.appPollsManager.getPollVoteRestriction(props.poll.id).then((state) => {
      if(!cleaned) applyServerVoteRestriction(state);
    });
    subscribeOn(rootScope)('poll_vote_restriction', ({pollId, state}) => {
      if(pollId === props.poll.id) applyServerVoteRestriction(state);
    });

    const [pollOptions, , findOptionIndex] = usePollOptionsStore({
      props,
      userId: rootScope.myId
    });

    // * an answer that leaves the poll takes its tick with it for good: another one given its bytes later is not ticked
    createComputed(() => {
      pollOptions.forEach((answer) => answer.option);
      setChosenOptions((prev) => {
        const next = prev.filter((option) => untrack(() => findOptionIndex(option)) !== -1);
        return next.length === prev.length ? prev : next;
      });
    });
    const chosenIndexes = createMemo(() => chosenOptions().map(findOptionIndex).filter((index) => index !== -1));

    const {
      question,
      descriptionText,
      descriptionEntities,
      allowMultipleAnswers,
      hasCorrectAnswer,
      showWhoVoted,
      closed,
      hideResults,
      closesAtTimestamp,
      votersCount,
      recentVoters,
      hasMediaInOptions,
      hasExplanation,
      hasSelectedSomething,
      isShowingResult,
      hasTypedNewOption,
      isReadOnly,
      canShowAddOption,
      canShowCloseTimer,
      canShowViewResults,
      willFooterBeClickable,
      explanationPhoto,
      explanationVideo,
      explanationDocument,
      explanationGeo,
      explanationWebPage,
      descriptionPhoto,
      descriptionVideo,
      descriptionDocument,
      descriptionGeo,
      descriptionWebPage,
      getOverridenMessage,
      initialIdxFromShuffledIdx,
      getResultForOption,
      getPhotoForOption,
      getVideoForOption,
      getStickerForOption,
      getGeoForOption,
      getWebPageForOption
    } = usePollDerivedProps({
      props,
      pollOptions,
      chosenIndexes,
      newOptionText: () => isAddingNewOptionActive() ? newOption.text : '',
      activeVoteRestriction
    });
    const voteRestrictionDisplayState = createMemo(() =>
      getPollVoteRestrictionDisplayState(activeVoteRestriction(), hideResults())
    );

    const isChecked = createSelector(chosenIndexes, (index: number, indices) => indices.includes(index));

    setCanFooterBeClickable(willFooterBeClickable());

    const resetInteractiveState = () => batch(() => {
      setChosenOptions([]);
      setIsAddingNewOptionActive(false);
      setNewOption(reconcile({text: '', entities: []}));
      inputField?.setValueSilently('');
    });

    const {
      sendVoteMutation,
      wrappedSendVote,
      delayedSendVotePending,
      addOptionMutation,
      wrappedAddOption
    } = usePollMutations({
      getOverridenMessage,
      isRegularSurface: () => props.isRegularSurface,
      isShowingResult,
      canShowAddOption,
      initialIdxFromShuffledIdx,
      newOption,
      activeVoteRestriction,
      onVoteRestriction,
      showVoteRestriction,
      onSuccess: resetInteractiveState
    });

    createEffect(() => {
      if(activeVoteRestriction()) untrack(resetInteractiveState);
    });

    const isFooterPending = createMemo(() => sendVoteMutation.isPending() || addOptionMutation.isPending() || newOption.attachment?.type === 'pending');
    const isFooterClickable = createMemo(() => canFooterBeClickable() && !isFooterPending());
    const optionTabStop = createMemo(() => {
      const option = focusedOption();
      return option && pollOptions.includes(option) ? option : pollOptions[0];
    });

    // * the footer stops being a button while it holds the focus (the vote has gone, the option is added): the focus
    // * goes to the answers, or the next Enter, an auto-repeated one too, would reach the composer and send its draft
    createEffect(on(willFooterBeClickable, (clickable) => {
      if(clickable || !Modes.a11y || !footerElement.matches(':focus')) return;
      const answers = getAnswers(answersElement);
      (answers.find((answer) => answer.getAttribute('aria-checked') === 'true') ||
        answers.find((answer) => answer.getAttribute('tabindex') === '0') ||
        answers[0])?.focus();
    }, {defer: true}));

    // * messages being selected: the poll takes no keys, as the bubble takes the pointer's presses from it - the click
    // * a key gives an answer or the footer would vote instead of selecting (only the a11y layer has such keys)
    const selection = props.selection;
    if(selection && Modes.a11y) {
      const onSelecting = (selecting: boolean) => props.element.inert = selecting;
      onSelecting(selection.isSelecting);
      selection.addEventListener('toggle', onSelecting);
      onCleanup(() => selection.removeEventListener('toggle', onSelecting));
    }

    const mediaViewerPayload = createMemo(() => {
      let idxSeed = 0;

      const media: (Photo.photo | Document.document)[] = [];
      const indexes: MediaViewerPayloadIndexes = {
        options: new Map()
      };

      const descMedia = descriptionPhoto() || descriptionVideo();
      if(descMedia) {
        media.push(descMedia);
        indexes.description = idxSeed++;
      }

      const explMedia = explanationPhoto() || explanationVideo();
      if(explMedia) {
        media.push(explMedia);
        indexes.explanation = idxSeed++;
      }

      props.poll.answers.forEach((option, idx) => {
        const optionMedia = getPhotoForOption(idx) || getVideoForOption(idx);
        if(optionMedia) {
          media.push(optionMedia);
          indexes.options.set(idx, idxSeed++);
        }
      });

      return {media, indexes};
    });

    const refuseScheduled = () => refuseScheduledAction(props.message, 'ScheduledMessages.PollUnavailable');

    // * by the answer, not its place: the row of a deleted answer stays while it fades out, over the place another took
    const handleToggle = (option: Uint8Array) => {
      const index = findOptionIndex(option);
      if(index === -1 || refuseScheduled()) {
        return;
      }

      const restriction = activeVoteRestriction();
      if(restriction) {
        showVoteRestriction(restriction);
        return;
      }

      if(!allowMultipleAnswers()) {
        wrappedSendVote([index]);
        return;
      }

      setChosenOptions((prev) => {
        if(prev.some((chosen) => compareUint8Arrays(chosen, option))) {
          return prev.filter((chosen) => !compareUint8Arrays(chosen, option));
        } else {
          return [...prev, option];
        }
      });
    };

    const handleNewOptionChanged = (values: Partial<NewOptionValues>) => batch(() => {
      const previousAttachment = unwrap(newOption.attachment);
      let nextAttachment = 'attachment' in values ? values.attachment : previousAttachment;
      const hasTextUpdate = 'text' in values && 'entities' in values;
      const sliced = hasTextUpdate ?
        sliceTextWithEntities(values.text ?? '', values.entities ?? [], 0, maxOptionLength()) :
        undefined;

      if(sliced && !sliced.text) nextAttachment = undefined;

      if(previousAttachment !== nextAttachment) setNewOption({attachment: nextAttachment});
      if(!sliced) return;

      setNewOption(sliced.text ? sliced : {...sliced, attachment: undefined});
      if(inputField && sliced.text.length < inputField.value.length) {
        inputField.setValueSilently(sliced);
        placeCaretAtEnd(inputField.input, true);
      }
    });

    onCleanup(() => {
      cleaned = true;
      self.clearTimeout(voteRestrictionExpiryTimeout);
    });

    const openViewResults = async() => {
      // * over the results of another poll, as the official clients open them: Back returns to those
      const top = lastItem(appSidebarRight.getHistory());
      if(!(top instanceof AppPollResultsTab && top.pollId === props.poll.id)) {
        await appSidebarRight.createTab(AppPollResultsTab).open(getOverridenMessage());
      }

      appSidebarRight.reveal();
    };

    const onFooterClick = wrapAsyncClickHandler(async() => {
      if(!willFooterBeClickable() || isFooterPending()) return;
      if(hasTypedNewOption()) await wrappedAddOption();
      else if(canShowViewResults()) await openViewResults();
      else if(hasSelectedSomething()) await sendVoteMutation.mutateAsync(chosenIndexes());
    });

    // * the answer may also come from another tab or device
    let votedHere = false;
    createEffect(() => {
      if(sendVoteMutation.isPending()) votedHere = true;
      else if(sendVoteMutation.isError()) votedHere = false;
    });

    subscribeOn(rootScope)('poll_update', ({poll, results}) => {
      if(poll.id !== props.poll.id) return;

      // * an update also comes with every vote of others
      const isOwnAnswer = votedHere && !props.poll.chosenIndexes?.length && !!poll.chosenIndexes?.length;
      if(isOwnAnswer) votedHere = false;
      props.poll = poll;
      props.results = results;
      if(hasUnreadPollVotes(props.message, results)) props.onUnreadVotes?.();

      if(isOwnAnswer && poll.pFlags.quiz) {
        if(hasSelectedCorrectAnswers(poll)) setIsConfettiActive(true);
        else if(results.solution && !hideResults()) setExplanationToggled(true);
      }
    });

    createEffect(() => {
      const el = descriptionElement();
      if(!el) return;
      attachSpoilerOverlay(el, props);
    });

    const getMedia = (idx: number) => mediaViewerPayload().media[idx];
    props.controls.getMedia = getMedia;
    props.controls.openMediaViewer = (idx: number) => {
      const getTarget = (idx: number): AppMediaViewerStaticTargetType => {
        const element = elementByIndexMap.get(idx)?.querySelector<HTMLElement>('.media-video, .media-photo');
        return {
          media: getMedia(idx),
          element: element!,
          fromId: props.message.fromId ?? props.peerId,
          timestamp: props.message.date,
          peerId: props.message.peerId ?? props.peerId,
          // * what is forwarded by it: under the id of a scheduled message the chat has another one, and a message on its way has none
          mid: isRegularPollMessage(props.message, props.isRegularSurface) && !isLocalMessage(props.message) ?
            props.message.mid :
            undefined
        };
      };

      new AppMediaViewerStatic().openMedia({
        allTargets: mediaViewerPayload().media.map((_, idx) => getTarget(idx)),
        index: idx,
        fromRight: 0,
        ...getTarget(idx)
      });
    };

    let highlightedTimeout: number;

    props.controls.highlightAnswer = (idx?: number | null) => {
      self.clearTimeout(highlightedTimeout);
      setSlowHighlightedIndexes([]);

      if(typeof idx === 'number') {
        setHighlightedIndexes([idx]);
      } else {
        setHighlightedIndexes([]);
      }
    };

    props.controls.highlightAnswerWithTimeout = (idx: number, timeout: number) => {
      self.clearTimeout(highlightedTimeout);
      setSlowHighlightedIndexes([idx]);
      highlightedTimeout = self.setTimeout(() => setSlowHighlightedIndexes([]), timeout);
    };

    return (
      <PollMessageContentPropsContext.Provider value={props}>
        <Show when={isConfettiActive()}>
          <AutoStartedConfetti onEnd={() => setIsConfettiActive(false)} />
        </Show>
        <Show when={descriptionWebPage()} keyed>
          {(webPage) => (
            <PollWebPageMedia
              class={styles.pollDescriptionWebPage}
              compact={false}
              webPage={webPage}
            />
          )}
        </Show>
        <Show when={descriptionPhoto() || descriptionVideo() || descriptionGeo()}>
          <div class={styles.pollDescriptionMediaWrapper}>
            <div class={styles.pollDescriptionMedia} use:dataPollViewerIdx={[mediaViewerPayload().indexes.description, elementByIndexMap]}>
              <Switch>
                <Match when={descriptionPhoto()}>
                  {(photo) => (
                    <PhotoTsx
                      photo={photo()}
                      loadPromises={unwrap(props.loadPromises)}
                      autoDownloadSize={props.autoDownload?.photo}
                      lazyLoadQueue={unwrap(props.lazyLoadQueue)}
                      uploadingFileName={props.uploadingFileNames?.description}
                    />
                  )}
                </Match>
                <Match when={descriptionVideo()}>
                  {(video) => (
                    <VideoTsx
                      doc={video()}
                      loadPromises={unwrap(props.loadPromises)}
                      group={props.animationGroup}
                      autoDownload={unwrap(props.autoDownload)}
                      boxWidth={mediaSizes.active.regular.width}
                      boxHeight={mediaSizes.active.regular.height}
                      withPreview
                      lazyLoadQueue={unwrap(props.lazyLoadQueue) || undefined}
                      uploadingFileName={props.uploadingFileNames?.description}
                    />
                  )}
                </Match>
                <Match when={descriptionGeo()}>
                  {(geo) => (
                    <GeoPreview
                      class={styles.geo}
                      geo={geo()}
                    />
                  )}
                </Match>
              </Switch>
            </div>
          </div>
        </Show>
        <Show when={descriptionDocument() && !descriptionPhoto() && !descriptionVideo()}>
          <div class={styles.pollDocumentWrapper}>
            <DocumentTsx
              message={props.message}
              doc={descriptionDocument()}
              slot={0.1}
              loadPromises={unwrap(props.loadPromises)}
              lazyLoadQueue={unwrap(props.lazyLoadQueue) || undefined}
              autoDownloadSize={props.autoDownload?.file}
              sizeType='documentName'
              canTranscribeVoice={false}
              uploadingFileName={props.uploadingFileNames?.description}
            />
          </div>
        </Show>
        <Show when={descriptionText()}>
          <div ref={setDescriptionElement} class={styles.description} dir="auto">
            <TranslatableMessageTsx
              peerId={props.peerId}
              textWithEntities={{_: 'textWithEntities', text: descriptionText(), entities: unwrap(descriptionEntities()) ?? []}}
              richTextOptions={{middleware: createMiddleware().get(), loadPromises: unwrap(props.loadPromises)}}
            />
          </div>
        </Show>
        <div class={styles.header}>
          <div class={styles.headerTitleContainer}>
            <div class={styles.headerTitle} id={questionId} dir="auto">
              <TranslatableMessageTsx
                peerId={props.peerId}
                textWithEntities={unwrap(question())}
                richTextOptions={{middleware, loadPromises: unwrap(props.loadPromises)}}
              />
            </div>
            <div class={styles.headerSubtitle}>
              <PollType closed={closed()} hasCorrectAnswer={hasCorrectAnswer()} showWhoVoted={showWhoVoted()} />
              <Transition name='fade-2'>
                <Show when={isShowingResult() && recentVoters().length > 0}>
                  <AvatarGroup peerIds={recentVoters()} />
                </Show>
              </Transition>
            </div>
          </div>

          <Show when={hasExplanation()}>
            <ButtonIconTsx icon='lamp' ariaLabel='AccDescrQuizExplanation' aria-expanded={explanationToggled()} onClick={() => setExplanationToggled(p => !p)} />
          </Show>
        </div>

        <Show when={explanationToggled()}>
          <Explanation
            text={props.results?.solution ?? ''}
            entities={props.results?.solution_entities ?? []}
            photo={explanationPhoto()}
            video={explanationVideo()}
            document={explanationDocument()}
            geo={explanationGeo()}
            webPage={explanationWebPage()}
            pollViewerPayload={[mediaViewerPayload().indexes.explanation, elementByIndexMap]}
          />
        </Show>

        <div ref={answersElement} role={allowMultipleAnswers() ? 'group' : 'radiogroup'} aria-labelledby={questionId} onKeyDown={moveFocusBetweenAnswers}>
          <TransitionGroup name='fade-2' moveClass='t-move'>
            <For each={pollOptions}>
              {(option, index) => {
                const initialIdx = createMemo(() => initialIdxFromShuffledIdx(index()));

                return (
                  <PollOption
                    text={option.text}
                    withMedia={hasMediaInOptions()}
                    photo={getPhotoForOption(initialIdx())}
                    video={getVideoForOption(initialIdx())}
                    sticker={getStickerForOption(initialIdx())}
                    geo={getGeoForOption(initialIdx())}
                    webPage={getWebPageForOption(initialIdx())}
                    allowMultipleAnswers={allowMultipleAnswers()}
                    hasCorrectAnswer={hasCorrectAnswer()}
                    checked={isChecked(index())}
                    tabStop={allowMultipleAnswers() || option === optionTabStop()}
                    onToggle={() => handleToggle(option.option)}
                    onFocus={() => setFocusedOption(option)}
                    pollViewerPayload={[mediaViewerPayload().indexes.options.get(initialIdx()), elementByIndexMap]}
                    initialIdx={initialIdx()}
                    result={getResultForOption(initialIdx())}
                    voteRestricted={!!activeVoteRestriction()}
                    readOnly={isReadOnly()}
                    isPendingVote={delayedSendVotePending()}
                    votePending={sendVoteMutation.isPending()}
                    hideResults={hideResults()}
                    highlighted={highlightedIndexes().includes(initialIdx())}
                    slowHighlighted={slowHighlightedIndexes().includes(initialIdx())}
                    uploadingFileName={props.uploadingFileNames?.answers?.[initialIdx()]}
                  />
                );
              }}
            </For>
          </TransitionGroup>
        </div>

        <Show when={canShowAddOption()}>
          <div style={{overflow: 'hidden'}}>
            <AddOption
              inputFieldRef={(value: InputField) => void (inputField = value)}
              value={newOption.text}
              attachment={newOption.attachment}
              onPartialChange={handleNewOptionChanged}
              onEnter={wrappedAddOption}
              active={isAddingNewOptionActive()}
              onActiveChange={(active) => {
                if(active && refuseScheduled()) return;
                setIsAddingNewOptionActive(active);
              }}
              isPending={addOptionMutation.isPending()}
            />
          </div>
        </Show>

        <Space amount='0.25rem' />
        <div class={styles.footer}>
          <div
            ref={footerElement}
            class={styles.footerButton}
            role={willFooterBeClickable() ? 'button' : undefined}
            // * -1 while it is not a button: it keeps the focus it holds until the focus is moved on
            tabIndex={Modes.a11y ? (willFooterBeClickable() ? 0 : -1) : undefined}
            aria-disabled={willFooterBeClickable() ? isFooterPending() : undefined}
            classList={{
              [styles.clickable]: isFooterClickable(),
              [styles.outgoing]: props.isOutgoing
            }}
            use:ripple={isFooterClickable()}
            onClick={onFooterClick}
          >
            <Transition
              name='fade-2'
              mode='outin'
              onAfterExit={() => {
                setCanFooterBeClickable(willFooterBeClickable());
              }}
            >
              <Switch>
                <Match when={voteRestrictionDisplayState().showVotersCount}>
                  <PollVotes
                    votersCount={votersCount()}
                    closed={closed()}
                    hasCorrectAnswer={hasCorrectAnswer()}
                    showWhoVoted={showWhoVoted()}
                  />
                </Match>
                <Match when={hasTypedNewOption()}>
                  <I18nTsx key='Save' />
                </Match>
                <Match when={canShowViewResults()}>
                  <I18nTsx key='Chat.Poll.ViewVotes' args={votersCount()?.toString()} />
                </Match>
                <Match when={hasSelectedSomething()}>
                  <I18nTsx key='Chat.Poll.SubmitVote' />
                </Match>
                <Match when={isShowingResult() || isReadOnly() || !allowMultipleAnswers() && votersCount() > 0}>
                  <PollVotes
                    votersCount={votersCount()}
                    closed={closed()}
                    hasCorrectAnswer={hasCorrectAnswer()}
                    showWhoVoted={showWhoVoted()}
                  />
                </Match>
                <Match when>
                  <I18nTsx key='Chat.Poll.SelectAnOption' />
                </Match>
              </Switch>
            </Transition>
          </div>
        </div>

        <Show when={canShowCloseTimer()}>
          <div class={styles.timer}>
            <RemainingTime finishTimestamp={closesAtTimestamp()}>
              {(time) => <I18nTsx key='Chat.Poll.EndsIn' args={[time()]} />}
            </RemainingTime>
          </div>
        </Show>

        <Space amount='1rem' />
      </PollMessageContentPropsContext.Provider>
    );
  };
