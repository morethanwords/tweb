import fieldSectionStyles from '@/scss/modulePartials/fieldSectionCaption.module.scss';
import {IconTsx} from '@components/iconTsx';
import Scrollable from '@components/scrollable2';
import {Skeleton} from '@components/skeleton';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import Modes from '@config/modes';
import {getMovedFocusOptions} from '@helpers/dom/focusTrap';
import {HeightTransition} from '@helpers/solid/heightTransition';
import {I18nTsx} from '@helpers/solid/i18n';
import {useEdgeAutoScroll} from '@helpers/solid/useEdgeAutoScroll';
import classNames from '@helpers/string/classNames';
import useElementSize from '@hooks/useElementSize';
import {useObserveResize} from '@hooks/useObserveResize';
import {useScrollPosition} from '@hooks/useScrollPosition';
import {AiComposeTone} from '@layer';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {batch, createComputed, createEffect, createMemo, createSignal, onCleanup, Show} from 'solid-js';
import {reconcile, SetStoreFunction} from 'solid-js/store';
import {TransitionGroup} from 'solid-transition-group';
import {usePopupContext} from '../indexTsx';
import styles from './bodyContent.module.scss';
import {chooseByUser, takeSavedSendStyle, useAiEditorPopupContext, useAiEditorRequest} from './context';
import showCreateTonePopup from './createTonePopup';
import {CreatorLink} from './creatorLink';
import {useMaxSavedTones} from './limits';
import {cachedComposedMessages, CreateTone, Divider, Original, Result, Tone, ToneButtons} from './parts';
import {ComposeMessageWithAiArgs} from '@lib/appManagers/aiTonesManager';
import {
  AiComposerPromptField,
  AiComposerSection,
  useAiComposerPromptGeneration,
  useAiComposerPromptInput,
  useAiComposerPromptMaxLength
} from './composerParts';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getAiSendStyleTab} from '@components/chat/aiSendStyles';
import {useAiEditorTones, useKeptToneChoice} from './tones';


export const StyleTab = () => {
  const {rootScope} = useHotReloadGuard();
  const popupContext = usePopupContext();
  const context = useAiEditorPopupContext();
  const {
    text: originalText,
    promptTextSignal: [promptText, setPromptText],
    primaryActionSignal: [, setPrimaryAction],
    resultTextSignal: [resultText],
    resultRichMessageSignal: [resultRichMessage]
  } = context;

  // a switch by the original goes once there is a result, which has one of its own: the focus goes over to it
  let emojifyCheckbox: HTMLElement | undefined;
  const setEmojifyCheckbox = (element: HTMLElement) => emojifyCheckbox = element;
  const switchEmojify = (on: boolean) => {
    const focused = Modes.a11y && !!emojifyCheckbox && emojifyCheckbox.ownerDocument.activeElement === emojifyCheckbox;
    chooseByUser(context, () => setEmojify(on));
    // the original's switch is pressed inside a batch of its own: the result's one is there after it
    if(focused) queueMicrotask(() => emojifyCheckbox?.focus(getMovedFocusOptions()));
  };

  const hasArrows = !IS_TOUCH_SUPPORTED;

  const savedSendStyle = takeSavedSendStyle(context, (style) => getAiSendStyleTab(style) === 'style');

  const [emojify, setEmojify] = createSignal(!!savedSendStyle?.emojify);
  const [promptPending, setPromptPending] = createSignal(false);
  const [promptSelected, setPromptSelected] = createSignal(false);
  const [tonesListEl, setTonesListEl] = createSignal<HTMLDivElement>();
  const [selectedTone, setSelectedTone] = createSignal<AiComposeTone>();

  const maxPromptLength = useAiComposerPromptMaxLength();
  const promptLength = () => [...promptText()].length;
  const canGeneratePrompt = () => (
    !!promptText().trim() &&
    promptLength() <= maxPromptLength() &&
    !promptPending()
  );
  const hasResult = () => !!(resultRichMessage() || resultText());
  const {
    appliedPrompt,
    generate: generateWithPrompt,
    reset: resetAppliedPrompt
  } = useAiComposerPromptGeneration({
    active: promptSelected,
    canGenerate: canGeneratePrompt,
    prompt: promptText
  });

  const maxSavedTones = useMaxSavedTones();

  const scrollableSize = hasArrows ? useElementSize(() => tonesListEl()!) : {width: 0, height: 0};
  const scrollFromStart = hasArrows ? useScrollPosition(tonesListEl, 'x') : () => 0;
  const isScrolledToStart = () => scrollFromStart() <= 1;
  const isScrolledToEnd = () => {
    const el = tonesListEl();
    return !el || el.scrollWidth - scrollFromStart() - scrollableSize.width <= 1;
  };

  const fitTones = () => {
    const list = tonesListEl();
    if(!list) return;
    const style = getComputedStyle(list);
    const minWidth = parseFloat(style.getPropertyValue('--tone-min-width'));
    const gap = parseFloat(style.columnGap) || 0;
    const width = list.clientWidth - parseFloat(style.paddingInlineStart);
    const count = [...list.children].filter((child) => !child.classList.contains(styles.exit)).length;
    if(count * minWidth + (count - 1) * gap <= width) {
      list.style.removeProperty('--tone-width');
      return;
    }

    const whole = Math.max(1, Math.floor((width - minWidth / 2) / (minWidth + gap)));
    list.style.setProperty('--tone-width', (width - whole * gap) / (whole + .5) + 'px');
  };
  useObserveResize(() => tonesListEl()!, fitTones);
  createEffect(() => {
    const list = tonesListEl();
    if(!list) return;
    const observer = new MutationObserver(fitTones);
    observer.observe(list, {childList: true});
    onCleanup(() => observer.disconnect());
  });

  const selectedToneAuthorId = createMemo(() => {
    const tone = selectedTone();
    const peerId = tone?._ === 'aiComposeTone' ? tone.author_id?.toPeerId() : undefined;
    return peerId !== rootScope.myId ? peerId : undefined;
  });

  const aiTones = useAiEditorTones(context);
  const {list: tones, setList: setTones} = aiTones;
  const keptToneChoice = useKeptToneChoice(aiTones, savedSendStyle, selectedTone, setSelectedTone);

  const savedTones = () => tones.filter(tone => tone._ === 'aiComposeTone' && !aiTones.isOutOfList(tone)).length;

  if(hasArrows) {
    useEdgeAutoScroll({
      axis: () => 'horizontal',
      container: tonesListEl,
      listenTo: () => popupContext.element,
      innerThreshold: () => 32,
      outerThreshold: () => 16,
      interval: () => 320,
      startInterval: () => 800,
      startDelay: () => 200,
      padding: () => 4,
      rampFactor: () => 0.75
    });
  }

  const onSelectTone = (tone: AiComposeTone) => chooseByUser(context, () => {
    keptToneChoice.cancel();
    setPromptSelected(false);
    resetAppliedPrompt();
    if(tone === selectedTone()) setSelectedTone();
    else setSelectedTone(tone);
  });

  const onSelectPrompt = () => chooseByUser(context, () => {
    keptToneChoice.cancel();
    const selected = !promptSelected();
    setPromptSelected(selected);
    resetAppliedPrompt();
    setSelectedTone();
    if(selected) setEmojify(false);
  });

  const onPromptInput = (value: string) => {
    setPromptText(value);
    resetAppliedPrompt(value);
  };

  const setPromptInputField = useAiComposerPromptInput({
    active: promptSelected,
    onSubmit: generateWithPrompt
  });

  createEffect(() => {
    if(!promptSelected() || hasResult()) return;
    const action = {
      disabled: () => !canGeneratePrompt(),
      langKey: 'AiEditor.Generate' as const,
      onClick: generateWithPrompt
    };
    setPrimaryAction(action);
    onCleanup(() => setPrimaryAction((current) => current === action ? undefined : current));
  });

  // * an edit of the chosen tone keeps its key: what it asks for is asked anew all the same
  const [toneEdits, setToneEdits] = createSignal(0);
  const toneRequest = createMemo(() => {
    toneEdits();
    return keptToneChoice.request();
  });

  const [lastPrompt, setLastPrompt] = createSignal<string>();
  createComputed(() => {
    const prompt = appliedPrompt();
    if(prompt) setLastPrompt(prompt);
  });
  useAiEditorRequest(context, () => ({
    text: originalText,
    // * a prompt chosen says so even before one is written: nothing of it can be kept for the chat
    customPrompt: promptSelected() ? lastPrompt() ?? '' : undefined,
    ...toneRequest(),
    emojify: emojify()
  }));

  const getToneContextMenu = (tone: AiComposeTone) => {
    if(tone._ !== 'aiComposeTone' || aiTones.isOutOfList(tone)) return undefined;

    const isSaved = !tone.pFlags.creator;

    const onEdit = useEditTone({tone, tones, setTones, onEdited: () => {
      if(tone === selectedTone()) setToneEdits((edits) => edits + 1);
    }});
    const onShare = useShareTone({tone});
    const onDelete = useDeleteTone({tone, isSaved, setTones});

    return {
      isSaved,
      onEdit,
      onShare,
      onDelete
    };
  };

  return (
    <div>
      <AiComposerSection>
        {/* the styles to choose from head the section of the text they are tried on */}
        <div class={styles.sectionWrapper}>
          <Scrollable class={styles.tonesList} ref={setTonesListEl} axis='x' relative>
            <TransitionGroup name='fade-2' moveClass='t-move' onBeforeExit={(el) => el.classList.add(styles.exit)}>
              <Tone
                icon='prompt'
                name={<I18nTsx key='AiEditor.Prompt' />}
                selected={promptSelected()}
                onClick={onSelectPrompt}
              />
              <Show when={aiTones.state() === 'ready'}>
                <>
                  <ToneButtons tones={tones} chosen={selectedTone()} onChoose={onSelectTone} contextMenu={getToneContextMenu} />
                  <Show when={savedTones() < maxSavedTones()}>
                    <CreateTone
                      onCreate={(createdTone) => {
                        tonesListEl()?.scrollTo({left: 0, behavior: 'instant'});
                        setTones(prev => [createdTone, ...prev]);
                      }}
                    />
                  </Show>
                </>
              </Show>
              <Show when={aiTones.state() === 'pending'}>
                {[1, 2, 3, 4].map(() => (
                  <div class={styles.toneSkeleton}>
                    <Skeleton.Div class={styles.toneSkeletonIcon} secondary></Skeleton.Div>
                    <Skeleton.Div class={styles.toneSkeletonText} textLine secondary></Skeleton.Div>
                  </div>
                ))}
              </Show>
            </TransitionGroup>
          </Scrollable>
          {hasArrows && (
            <>
              <IconTsx
                class={classNames(styles.sectionArrow, styles.sectionArrowStart)}
                classList={{
                  [styles.hidden]: isScrolledToStart()
                }}
                icon='arrowhead'
              />
              <IconTsx
                class={classNames(styles.sectionArrow, styles.sectionArrowEnd)}
                classList={{
                  [styles.hidden]: isScrolledToEnd()
                }}
                icon='arrowhead'
              />
            </>
          )}
        </div>
        {/* what leaves takes its place at the top of this part, not over the styles */}
        <div class={styles.tonesRest}>
          <TransitionGroup
            name='fade-2'
            moveClass='t-move-std'
            onBeforeExit={el => {
              if(!(el instanceof HTMLElement)) return;
              el.classList.add(styles.exit);
            }}
          >
            <Show when={promptSelected()}>
              <div class={styles.promptField}>
                <AiComposerPromptField
                  instanceRef={setPromptInputField}
                  label='AiEditor.PromptPlaceholder'
                  maxLength={maxPromptLength()}
                  onRawInput={onPromptInput}
                  value={promptText()}
                />
              </div>
            </Show>
            {/* the styles end under the prompt they are written with, moving down as it comes */}
            <div class={styles.tonesBorder} />
            {/* Don't care about isAppearing here, original content is always initially uncollapsed */}
            <Original
              isAppearing={false}
              text={originalText}
              emojifyRef={setEmojifyCheckbox}
              onEmojify={!emojify() && !selectedTone() && !promptSelected() ?
                () => switchEmojify(true) :
                undefined}
            />
            <Show when={emojify() || selectedTone() || appliedPrompt()}>
              <Divider />
              <Result
                emojify={emojify()}
                emojifyRef={setEmojifyCheckbox}
                onEmojify={() => switchEmojify(!emojify())}
                onPendingChange={setPromptPending}
                composeMessageWithAiArgs={{
                  text: originalText,
                  customPrompt: appliedPrompt(),
                  ...toneRequest(),
                  emojify: emojify()
                }}
              />
            </Show>
          </TransitionGroup>
        </div>
      </AiComposerSection>
      <HeightTransition>
        <Show when={selectedToneAuthorId()}>
          {(authorId) => (
            <div style={{overflow: 'hidden'}}>
              <div class={fieldSectionStyles.fieldSectionCaption}>
                <I18nTsx
                  key='AiEditor.StyleBy'
                  args={[
                    <CreatorLink peerId={authorId()} onClick={() => popupContext.hide()} />
                  ]}
                />
              </div>
            </div>
          )}
        </Show>
      </HeightTransition>
    </div>
  );
};

type UseEditToneArgs = {
  tone: AiComposeTone.aiComposeTone;
  tones: AiComposeTone[];
  setTones: SetStoreFunction<AiComposeTone[]>;
  onEdited: () => void;
};

const useEditTone = ({
  tone,
  tones,
  setTones,
  onEdited
}: UseEditToneArgs) => {
  const {rootScope, HotReloadGuard} = useHotReloadGuard();

  if(!tone.pFlags.creator) return;

  return () => {
    showCreateTonePopup({
      HotReloadGuard,
      initialValues: {
        title: tone.title,
        emojiId: tone.emoji_id,
        prompt: tone.prompt,
        displayAuthor: !!tone.author_id
      },
      titleLangKey: 'AiEditor.NewStyle.TitleEdit',
      submitLangKey: 'Save',
      errorLangKey: 'AiEditor.NewStyle.ErrorEdit',
      onSubmit: async(payload) => {
        const updatedTone = await rootScope.managers.aiTonesManager.editTone({toneId: tone.id.toString(), ...payload});

        for(const [key] of cachedComposedMessages) {
          try {
            const keyData = JSON.parse(key) as ComposeMessageWithAiArgs;
            if(keyData.toneNameOrId?.toString() === tone.id.toString()) cachedComposedMessages.delete(key);
          } catch{}
        }

        if(!updatedTone) {
          throw new Error('Tone not found');
        }

        const prevTone = tones.find(t => t._ === 'aiComposeTone' && t.id.toString() === tone.id.toString());
        if(!prevTone) return;

        batch(() => {
          setTones(prev => [
            prevTone,
            ...prev.filter(t => t._ !== 'aiComposeTone' || t.id.toString() !== tone.id.toString())
          ]);
          setTones(0, reconcile(updatedTone));
        });
        onEdited();
      }
    })
  };
};

type UseShareToneArgs = {
  tone: AiComposeTone.aiComposeTone;
};

const useShareTone = ({tone}: UseShareToneArgs) => {
  const {rootScope, showSharingPickerPopup, PaidMessagesInterceptor} = useHotReloadGuard();

  return () => {
    showSharingPickerPopup({
      onSelect: async([peer]) => {
        const managers = bindManagersToSession(rootScope.managers);
        if(!peer) return;

        const preparedPaymentResult = await PaidMessagesInterceptor.prepareStarsForPayment({
          peerId: peer.peerId,
          messageCount: 1
        });

        if(preparedPaymentResult === PaidMessagesInterceptor.PaymentRejectedSymbol) throw new Error();

        const link = 'https://t.me/addstyle/' + tone.slug;
        managers.appMessagesManager.sendText({
          peerId: peer.peerId,
          threadId: peer.threadId,
          replyToMonoforumPeerId: peer.monoforumThreadId,
          text: link,
          confirmedPaymentResult: preparedPaymentResult
        });
      }
    });
  };
};

type UseDeleteToneArgs = {
  tone: AiComposeTone.aiComposeTone;
  isSaved: boolean;
  setTones: SetStoreFunction<AiComposeTone[]>;
};

const useDeleteTone = ({
  tone,
  isSaved,
  setTones
}: UseDeleteToneArgs) => {
  const {rootScope, toastNew, confirmationPopup} = useHotReloadGuard();

  return async() => {
    const managers = bindManagersToSession(rootScope.managers);
    try {
      if(isSaved) {
        await managers.aiTonesManager.removeSavedTone(tone.id);
      } else {
        try {
          await confirmationPopup({
            titleLangKey: 'AiEditor.DeleteStyle.Title',
            descriptionLangKey: 'AiEditor.DeleteStyle.Description',
            button: {langKey: 'Delete', isDanger: true}
          });
        } catch{
          return;
        }
        await managers.aiTonesManager.deleteTone(tone.id.toString());
      }

      setTones(prev => prev.filter(t => t._ !== 'aiComposeTone' || t.id !== tone.id))
    } catch{
      toastNew({
        langPackKey: 'AiEditor.StyleRemoveError'
      });
    }
  };
};
