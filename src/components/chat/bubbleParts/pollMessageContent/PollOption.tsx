import {IconTsx} from '@components/iconTsx';
import ripple from '@components/ripple';
import {Spinner} from '@components/spinner';
import {StickerPreview} from '@components/stickerPreview';
import PhotoTsx from '@components/wrappers/photoTsx';
import VideoTsx from '@components/wrappers/videoTsx';
import Modes from '@config/modes';
import {animateValue} from '@helpers/animateValue';
import {keepMe} from '@helpers/keepMe';
import clamp from '@helpers/number/clamp';
import formatNumber from '@helpers/number/formatNumber';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import {createDelayed} from '@helpers/solid/createDelayed';
import createMiddleware from '@helpers/solid/createMiddleware';
import {I18nTsx} from '@helpers/solid/i18n';
import {requestRAF} from '@helpers/solid/requestRAF';
import classNames from '@helpers/string/classNames';
import {Document, MessageMedia, Photo} from '@layer';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {LocalTextWithEntities} from '@types';
import {Accessor, createEffect, createMemo, createSignal, createUniqueId, JSX, Match, onCleanup, onMount, Show, splitProps, Switch} from 'solid-js';
import {unwrap} from 'solid-js/store';
import {Transition} from 'solid-transition-group';
import {InMessageCheckbox} from '../inMessageCheckbox';
import {leaveAnswers} from './answerFocus';
import {usePollMessageContentProps} from './context';
import {AvatarGroup, GeoPreview} from './parts';
import PathDot from './PathDot';
import {PollWebPageMedia} from './PollWebPageMedia';
import styles from './styles.module.scss';
import {GetStickerMediaResult, GetWebPageMediaResult} from './usePollDerivedProps';
import {dataPollViewerIdx, DataPollViewerIdxDirectivePayload, PollOptionResult, spinnerThickness} from './utils';


keepMe(ripple);
keepMe(dataPollViewerIdx);

const progressTransitionTimeBase = 600;
const boxSize = 32;

export const PollOption = (props: {
  withMedia?: boolean;
  photo?: Photo.photo;
  video?: Document.document;
  sticker?: GetStickerMediaResult;
  geo?: MessageMedia.messageMediaGeo | MessageMedia.messageMediaVenue;
  webPage?: GetWebPageMediaResult;
  text: LocalTextWithEntities;
  checked: boolean;
  tabStop: boolean;
  onToggle: () => void;
  onFocus: () => void;
  allowMultipleAnswers: boolean;
  hasCorrectAnswer: boolean;
  pollViewerPayload?: DataPollViewerIdxDirectivePayload;
  isPendingVote?: boolean;
  votePending: boolean;
  hideResults?: boolean;
  initialIdx?: number;
  highlighted?: boolean;
  slowHighlighted?: boolean;
  uploadingFileName?: string;

  result?: PollOptionResult;
  voteRestricted?: boolean;
  readOnly?: boolean;
}) => {
  const {TranslatableMessageTsx} = useHotReloadGuard();
  const contextProps = usePollMessageContentProps();
  if(!contextProps) throw new Error('PollMessageContentPropsContext is not provided');

  let clickableAreaElement!: HTMLDivElement;

  const isShowingResult = createMemo(() => !!props.result);
  const canActivate = createMemo(() => !props.readOnly && (!isShowingResult() || props.voteRestricted));
  const checked = createMemo(() => props.result?.chosen ?? props.checked);
  const showResultStats = createMemo(() => isShowingResult() && !props.hideResults);
  // Each already-voted or closed result must remain readable in focus mode.
  // These stops never activate a vote. Hidden results are not disclosed.
  const intendedTabIndex = () => Modes.a11y ? ((canActivate() && props.tabStop) || (!canActivate() && showResultStats()) ? 0 : -1) : undefined;
  const labelId = createUniqueId();
  const resultId = createUniqueId();

  const activate = () => {
    if(canActivate() && !props.votePending) props.onToggle();
  };

  const [canAnimate, setCanAnimate] = createSignal(false);

  const [canShowPercentage, setCanShowPercentage] = createSignal(isShowingResult());

  const percentage = createMemo(() => clamp(props.result?.percent ?? 0, 0, 100));

  const canShowPercentageCheckbox = createMemo(() => (
    isShowingResult() && canShowPercentage() &&
    (!!props.result?.chosen || props.hasCorrectAnswer)
  ));

  // So it waits a little bit for the spinner to disappear
  const delayedIsPendingVote = createDelayed(() => props.isPendingVote ?? false, false, (value) => value ? -1 : 100);

  const showPathDot = createMemo(() => canAnimate() && isShowingResult() && !canShowPercentage() && !delayedIsPendingVote() && !props.hideResults);

  onMount(() => {
    requestRAF(() => {
      setCanAnimate(true);
    });
  });

  onCleanup(() => leaveAnswers(clickableAreaElement));

  createEffect(() => {
    if(isShowingResult()) {
      onCleanup(() => {
        setCanShowPercentage(false);
      });
    }
  });

  createEffect(() => {
    if(!props.slowHighlighted || !clickableAreaElement) return;

    requestRAF(() => {
      clickableAreaElement.classList.add(styles.hoveredTransition, styles.hovered);
    });

    onCleanup(() => {
      clickableAreaElement.classList.remove(styles.hovered);

      requestRAF(() => {
        clickableAreaElement.classList.remove(styles.hoveredTransition);
      });
    });
  });

  return (
    <div class={styles.pollOption} classList={{[styles.hasMedia]: props.withMedia}} data-poll-option-idx={props.initialIdx}>
      <div
        ref={clickableAreaElement}
        class={styles.clickableArea}
        classList={{
          [styles.pointerDisabled]: !canActivate(),
          [styles.outgoing]: contextProps.isOutgoing,
          [styles.hovered]: props.highlighted && !props.slowHighlighted
        }}
        role={props.allowMultipleAnswers ? 'checkbox' : 'radio'}
        aria-checked={checked()}
        aria-labelledby={labelId}
        aria-describedby={showResultStats() ? resultId : undefined}
        aria-disabled={!canActivate() || props.votePending}
        // Retain focus as the results appear; each disclosed result is a separate tab stop.
        tabindex={intendedTabIndex()}
        data-message-a11y-tabindex={intendedTabIndex()}
        use:ripple
        onClick={activate}
        onKeyDown={buttonKeyDown}
        onFocus={() => props.onFocus()}
      />
      <div class={styles.checkContainer} aria-hidden='true'>
        <Transition name='fade'>
          <Switch>
            <Match when={props.isPendingVote}>
              <div class={styles.spinnerContainer}>
                <Spinner thickness={spinnerThickness} />
              </div>
            </Match>
            <Match when={!isShowingResult() || props.hideResults}>
              <InMessageCheckbox
                class={styles.checkbox}
                checked={checked()}
                isOutgoing={contextProps.isOutgoing}
                round={!props.allowMultipleAnswers}
              />
            </Match>
            <Match when={canShowPercentage()}>
              <div class={styles.percent}>
                <AnimatedPercentage percentage={percentage()} canAnimate={canAnimate()} />
              </div>
            </Match>
          </Switch>
        </Transition>
      </div>
      <div class={styles.pollOptionSpacerFirst}></div>
      <div class={styles.labelRow}>
        <div class={styles.labelText} id={labelId} dir="auto">
          <TranslatableMessageTsx
            peerId={contextProps.peerId}
            textWithEntities={{_: 'textWithEntities', text: props.text.text, entities: unwrap(props.text.entities)}}
            richTextOptions={{middleware: createMiddleware().get(), loadPromises: unwrap(contextProps.loadPromises)}}
          />
        </div>
        <Show when={showResultStats() && props.result}>
          {(result) => (
            <span class='sr-only' id={resultId}>
              <I18nTsx key={Modes.a11y && props.hasCorrectAnswer ? 'Chat.Quiz.MembersAnswered' : 'Chat.Poll.MembersVoted'} args={[result().voters.toString()]} />
              {' · '}{percentage()}%
              <Show when={Modes.a11y && props.hasCorrectAnswer && (result().chosen || result().correct)}>
                {' · '}<I18nTsx key={result().correct ? 'AccDescrQuizCorrectAnswer' : 'AccDescrQuizIncorrectAnswer'} />
              </Show>
            </span>
          )}
        </Show>
        <Show when={isShowingResult() && props.result?.voters ? props.result : undefined}>
          {(result) => (
            <div class={styles.labelStats}>
              <div class={styles.labelNumber} aria-hidden={showResultStats()}>
                {formatNumber(result().voters, 1)}
              </div>
              <Show when={result().peerIds?.length > 0}>
                <AvatarGroup peerIds={result().peerIds} />
              </Show>
            </div>
          )}
        </Show>

        <Transition name='fade-2'>
          <Show when={isShowingResult() && canShowPercentage() && !props.hideResults && props.result}>
            {(result) => (
              <PollProgressLine
                progress={(result().percent || 0) / 100}
                canAnimate={canAnimate()}
                hasCorrectAnswer={props.hasCorrectAnswer}
                correct={result().correct}
              />
            )}
          </Show>
        </Transition>
        <Show when={showPathDot()}>
          <PathDot
            class={styles.pathDot}
            dotColor='var(--primary-color)'
            width={48}
            height={24}
            dotThickness={4}
            dotLength={3.6}
            radius={8}
            padding={0}
            duration={0.4}
            onAnimationEnd={() => void setCanShowPercentage(true)}
          />
        </Show>
        <Transition name='fade-2'>
          <Show when={canShowPercentageCheckbox() && props.hasCorrectAnswer && props.result?.chosen && !props.hideResults && props.result}>
            {(result) => (
              <div
                class={styles.chosenCheckboxDot}
                classList={{
                  [styles.correct]: !contextProps.isOutgoing && result().correct,
                  [styles.wrong]: !contextProps.isOutgoing && !result().correct
                }}
              />
            )}
          </Show>
        </Transition>
        <Transition name='fade-2'>
          <Show when={canShowPercentageCheckbox() && !props.hideResults && props.result}>
            {(result) => (
              <InMessageCheckbox
                round={!props.allowMultipleAnswers}
                class={styles.chosenCheckbox}
                classList={{
                  [styles.correct]: !contextProps.isOutgoing && props.hasCorrectAnswer && result().correct,
                  [styles.wrong]: !contextProps.isOutgoing && props.hasCorrectAnswer && !result().correct
                }}
                checked
                cross={props.hasCorrectAnswer ? !result().correct : undefined}
                isOutgoing={contextProps.isOutgoing}
              />
            )}
          </Show>
        </Transition>
      </div>
      <Show when={props.withMedia}>
        <div class={styles.pollOptionSpacerLast}></div>
        <Show
          when={props.webPage}
          keyed
          fallback={
            <div
              class={classNames(styles.pollOptionMedia, styles.stripped)}
              classList={{[styles.clickable]: !!props.video || !!props.photo || !!props.sticker || !!props.geo}}
              use:dataPollViewerIdx={props.pollViewerPayload}
            >
              <Switch>
                <Match when={props.photo}>
                  {(photo) => (
                    <PhotoTsx
                      photo={photo()}
                      boxWidth={boxSize}
                      boxHeight={boxSize}
                      loadPromises={unwrap(contextProps.loadPromises)}
                      autoDownloadSize={contextProps.autoDownload?.photo}
                      uploadingFileName={props.uploadingFileName}
                    />
                  )}
                </Match>
                <Match when={props.sticker}>
                  {(sticker) => (
                    <StickerPreview
                      class='poll-option-sticker'
                      doc={sticker().document}
                      animationGroup={contextProps.animationGroup}
                      width={boxSize}
                      height={boxSize}
                      stickerOptions={{
                        liteModeKey: 'stickers_chat',
                        withThumb: true,
                        noPremium: sticker().media.pFlags.nopremium
                      }}
                    />
                  )}
                </Match>
                <Match when={props.geo}>
                  {(geo) => <GeoPreview class={styles.pollOptionGeo} geo={geo()} />}
                </Match>
                <Match when={props.video}>
                  {(video) => (
                    <>
                      <VideoTsx
                        doc={video()}
                        loadPromises={unwrap(contextProps.loadPromises)}
                        group={contextProps.animationGroup}
                        autoDownload={unwrap(contextProps.autoDownload)}
                        boxWidth={boxSize}
                        boxHeight={boxSize}
                        withPreview
                        noInfo
                        noPlayButton
                        noAutoplayAttribute
                        lazyLoadQueue={unwrap(contextProps.lazyLoadQueue) || undefined}
                        uploadingFileName={props.uploadingFileName}
                      />
                      <div class={styles.pollOptionMediaDim}>
                        <Show when={video().type === 'gif'} fallback={
                          <div class={styles.pollOptionMediaPlay}>
                            <IconTsx icon='play_filled' />
                          </div>
                        }>
                          <div class={styles.pollOptionMediaGifLabel}>
                            GIF
                          </div>
                        </Show>
                      </div>
                    </>
                  )}
                </Match>
              </Switch>
            </div>
          }
        >
          {(webPage) => <PollWebPageMedia webPage={webPage} />}
        </Show>
      </Show>
    </div>
  );
};

const PollProgressLine = (inProps: JSX.HTMLAttributes<HTMLDivElement> & {
  progress: number;
  canAnimate: boolean;
  hasCorrectAnswer?: boolean;
  correct?: boolean;
}) => {
  const contextProps = usePollMessageContentProps();
  if(!contextProps) throw new Error('PollMessageContentPropsContext is not provided');

  const [props, restProps] = splitProps(inProps, ['class', 'classList', 'progress', 'canAnimate', 'hasCorrectAnswer', 'correct']);

  const animatedProgress = useAnimatedValueFromZero(
    () => props.progress,
    () => props.canAnimate,
    (value, prevValue) => progressTransitionTimeBase * Math.abs(value - prevValue)
  );

  return (
    <div
      class={classNames(styles.labelProgress, props.class)}
      classList={{
        [styles.correct]: !contextProps.isOutgoing && props.hasCorrectAnswer && props.correct,
        [styles.wrong]: !contextProps.isOutgoing && props.hasCorrectAnswer && !props.correct,
        ...props.classList
      }}
      {...restProps}>
      <div
        class={styles.labelProgressFill}
        style={{
          '--progress': animatedProgress()
        }}
      />
    </div>
  );
};

// Needs to be separate so it doesn't animate when results are not shown. Also it makes sure it resets when the vote is retracted.
const AnimatedPercentage = (props: {
  percentage: number;
  canAnimate: boolean;
}) => {
  const animatedPercentage = useAnimatedValueFromZero(
    () => props.percentage,
    () => props.canAnimate,
    (value, prevValue) => progressTransitionTimeBase * 1.5 * Math.abs(value - prevValue) / 100
  );

  return <>{animatedPercentage() | 0}%</>;
};

const useAnimatedValueFromZero = (value: Accessor<number>, canAnimate: Accessor<boolean>, getDurationFromValue: (value: number, prevValue: number) => number) => {
  let prevValue = 0;
  const [current, setCurrent] = createSignal(canAnimate() ? 0 : value());

  createEffect(() => {
    if(!canAnimate()) {
      prevValue = value();
      return;
    }

    if(value() === prevValue) return;

    const duration = getDurationFromValue(value(), prevValue);
    const cancel = animateValue(prevValue, value(), duration, setCurrent, {
      easing: p => p
    });

    prevValue = value();

    onCleanup(cancel);
  });

  return current;
}

export default PollOption;
