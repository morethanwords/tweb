import editableFieldStyles from '@/scss/modulePartials/editableFieldContent.module.scss';
import Button from '@components/buttonTsx';
import attachPlainMessageEditor from '@components/chat/inputEditor/plainField';
import InputField from '@components/inputField';
import Scrollable from '@components/scrollable2';
import Section from '@components/section';
import SimpleFormField from '@components/simpleFormField';
import Space from '@components/space';
import {wrapAsyncClickHandler} from '@helpers/wrapAsyncClickHandler';
import {toastNew} from '@components/toast';
import setAriaDisabled from '@helpers/dom/setAriaDisabled';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import {I18nTsx} from '@helpers/solid/i18n';
import classNames from '@helpers/string/classNames';
import I18n from '@lib/langPack';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import type SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import {createEffect, createSignal, onCleanup, Setter, Show} from 'solid-js';
import PopupElement, {createPopup, useSnitchedPopupContext} from '../indexTsx';
import {supportedDescriptionFormattingTypes} from './config';
import {EmojiButtonWithOpacity as EmojiDropdownButton} from './emojiButtonWithOpacity';
import {MediaAttachment} from './mediaAttachment';
import {PollOptionsSectionContent} from './pollOptionsSectionContent';
import {PollSettingsSectionContent} from './pollSettingsSectionContent';
import {
  CreatePollContext,
  CreatePollPayload,
  createPollStoreContextValue,
  SupportedMediaType,
  useCreatePollContext
} from './storeContext';
import styles from './styles.module.scss';
import {useCreatePollLimits} from './useCreatePollLimits';
import {createFormFieldClickHandler, getFinalPayload, hasMeaningfulChanges, interactableClass, usePollProblem, useSupportsMedia, useVisibleOptionsLeft, validateCountryRestriction, validateEndTime} from './utils';


type CreatePollPopupProps = {
  isBroadcast?: boolean;
  supportedMediaTypes?: SupportedMediaType[];
  quiz?: boolean;
  /** `false` when nothing was sent (the payment declined, no time picked): the poll stays to be sent again */
  onSubmit: (payload: CreatePollPayload, isDiscarded: () => boolean) => MaybePromise<boolean | void>;
};

export const CreatePollPopup = (props: CreatePollPopupProps) => {
  const {confirmationPopup} = useHotReloadGuard();

  const context = createPollStoreContextValue({
    isBroadcast: () => props.isBroadcast ?? false,
    supportedMediaTypes: () => props.supportedMediaTypes ?? [],
    quiz: props.quiz
  });
  const [countriesElement, setCountriesElement] = createSignal<HTMLElement>();
  let questionElement: HTMLElement | undefined;

  const {SnitchPopupContext, popupContext} = useSnitchedPopupContext();

  const isConfirmationNeededOnClose = () => {
    if(!hasMeaningfulChanges(context.store)) return false;

    return confirmationPopup({
      titleLangKey: 'CancelPollAlertTitle',
      descriptionLangKey: 'CancelPollAlertText',
      button: {
        langKey: 'Discard',
        isDanger: true
      }
    });
  };

  const onSubmit = wrapAsyncClickHandler(async() => {
    const isDiscarded = () => !!popupContext()?.destroyed;
    if(isDiscarded()) return;
    if(!validateCountryRestriction(
      context.store,
      context.isBroadcast(),
      () => toastNew({langPackKey: 'NewPoll.ChooseCountry'}),
      countriesElement()
    )) return;

    if(!validateEndTime(context.store)) return;

    if(await props.onSubmit(getFinalPayload(context), isDiscarded) === false) return;
    popupContext()?.destroy();
  });

  return (
    <PopupElement
      show
      class={styles.popup}
      containerClass={styles.container}
      isConfirmationNeededOnClose={isConfirmationNeededOnClose}
      initialFocus={() => questionElement}
    >
      <SnitchPopupContext />
      <CreatePollContext.Provider value={context}>
        <Header
          onSubmit={onSubmit}
        />
        <PopupElement.Body>
          <BodyContent questionRef={(element) => questionElement = element} setCountriesElement={setCountriesElement} />
        </PopupElement.Body>
      </CreatePollContext.Provider>
    </PopupElement>
  );
};

const Header = (props: {
  onSubmit: () => void;
}) => {
  const problem = usePollProblem();

  const onClick = () => {
    const langPackKey = problem();
    if(!langPackKey) return props.onSubmit();
    if(langPackKey !== true) toastNew({langPackKey});
  };

  return (
    <PopupElement.Header>
      <PopupElement.CloseButton />

      <PopupElement.Title>
        <I18nTsx key='NewPoll' />
      </PopupElement.Title>

      <Button
        ref={(element: HTMLElement) => createEffect(() => setAriaDisabled(element, !!problem()))}
        class={classNames(styles.confirmButton, problem() && styles.confirmButtonInactive)}
        primaryFilled
        onClick={onClick}
      >
        <I18nTsx key='Create' />
      </Button>
    </PopupElement.Header>
  );
};

const QuestionAndDescription = (props: {
  questionRef: (element: HTMLElement) => void
}) => {
  const context = useCreatePollContext();
  const {maxQuestionLength, maxDescriptionLength} = useCreatePollLimits();
  const supportsMedia = useSupportsMedia();

  const questionInput = new InputField({
    canWrapCustomEmojis: true,
    onRawInput: () => {
      const {value, entities} = getRichValueWithCaret(questionInput.input);
      context.setStore({
        question: value,
        questionEntities: entities
      });
    }
  });

  const questionInputEditor = attachPlainMessageEditor(questionInput.input);
  onCleanup(() => questionInputEditor.destroy());

  questionInput.input.classList.replace('input-field-input', editableFieldStyles.editableFieldContent);
  questionInput.input.setAttribute('aria-label', I18n.format('AskAQuestion', true));
  props.questionRef(questionInput.input);

  const descriptionInput = new InputField({
    canHaveFormatting: supportedDescriptionFormattingTypes,
    canWrapCustomEmojis: true,
    withLinebreaks: true,
    onRawInput: () => {
      const {value, entities} = getRichValueWithCaret(descriptionInput.input);
      context.setStore({
        description: value,
        descriptionEntities: entities
      });
    }
  });

  const descriptionInputEditor = attachPlainMessageEditor(descriptionInput.input);
  onCleanup(() => descriptionInputEditor.destroy());

  descriptionInput.input.classList.replace('input-field-input', editableFieldStyles.editableFieldContent);

  return (
    <>
      <SimpleFormField
        value={context.store.question}
        class={classNames(styles.flexFull, styles.formField)}
        withEndButtonIcon
        withMinHeight
        onClick={createFormFieldClickHandler(questionInput)}
      >
        <SimpleFormField.InputStub>
          {questionInput.input}
        </SimpleFormField.InputStub>
        <SimpleFormField.Label maxLength={maxQuestionLength()}>
          <I18nTsx key='AskAQuestion' />
        </SimpleFormField.Label>

        <SimpleFormField.SideContent withFixedIcon first last>
          <EmojiDropdownButton class={interactableClass} inputField={questionInput} />
        </SimpleFormField.SideContent>
      </SimpleFormField>

      <Space amount='1rem' class={styles.flexFull} />

      <SimpleFormField
        value={context.store.description}
        class={classNames(styles.flexFull, styles.formField)}
        withEndButtonIcon
        withMinHeight
        isMarkupTooltipHost
        onClick={createFormFieldClickHandler(descriptionInput)}
      >
        <SimpleFormField.InputStub>
          {descriptionInput.input}
        </SimpleFormField.InputStub>
        <SimpleFormField.Label><I18nTsx key='DescriptionOptionalPlaceholder' /></SimpleFormField.Label>
        <SimpleFormField.SideContent withFixedIcon first last>
          <EmojiDropdownButton class={interactableClass} inputField={descriptionInput} />
        </SimpleFormField.SideContent>
        <Show when={supportsMedia('photo') || supportsMedia('video')}>
          <SimpleFormField.WithAutoLengthCounter
            maxLength={maxDescriptionLength()}
            first={!context.store.descriptionAttachment}
            last
            withFixedIcon
          >
            <MediaAttachment
              btnClass={interactableClass}
              supportedMediaTypes={[
                ...(supportsMedia('photo') ? ['photo'] as const : []),
                ...(supportsMedia('video') ? ['video'] as const : []),
                ...(supportsMedia('gif') ? ['gif'] as const : [])
              ]}
              imgClass={styles.mediaAttachmentImage}
              attachedMedia={context.store.descriptionAttachment}
              onAttach={(value) => context.setStore('descriptionAttachment', value)}
            />
          </SimpleFormField.WithAutoLengthCounter>
        </Show>
      </SimpleFormField>
    </>
  );
};

const BodyContent = (props: {
  questionRef: (element: HTMLElement) => void,
  setCountriesElement: Setter<HTMLElement | undefined>
}) => {
  const context = useCreatePollContext();
  const [scrollable, setScrollable] = createSignal<HTMLElement>();
  const visibleOptionsLeft = useVisibleOptionsLeft();

  return (
    <PopupElement.Scrollable ref={setScrollable}>
      <Section>
        <QuestionAndDescription questionRef={props.questionRef} />
      </Section>

      <Section
        name='PollOptions'
        caption={
          <Show when={visibleOptionsLeft() > 0} fallback={<I18nTsx key='NewPoll.MaxOptions' />}>
            <I18nTsx key='NewPoll.OptionsLeft' args={visibleOptionsLeft().toString()} />
          </Show>
        }
      >
        <PollOptionsSectionContent scrollable={scrollable()} />
      </Section>

      <Section
        name='Settings'
        caption={context.store.hasCorrectAnswer ? <I18nTsx key='AddAnExplanationInfo' /> : undefined}
      >
        <PollSettingsSectionContent countriesElementRef={props.setCountriesElement} />
      </Section>
    </PopupElement.Scrollable>
  );
};

export function openCreatePollPopup(props: CreatePollPopupProps, HotReloadGuard: typeof SolidJSHotReloadGuardProvider) {
  createPopup(() => <HotReloadGuard><CreatePollPopup {...props} /></HotReloadGuard>);
}
