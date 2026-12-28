import {refuseScheduleTimeInPast} from '@components/popups/scheduleSendingPopup';
import type InputField from '@components/inputField';
import lastItem from '@helpers/array/lastItem';
import {createMemo} from 'solid-js';
import {unwrap} from 'solid-js/store';
import {AttachedMedia, CreatePollContextValue, CreatePollPayload, CreatePollStore, FinalizedAttachedMedia, StorePollOption, SupportedMediaType, useCreatePollContext} from './storeContext';
import {useCreatePollLimits} from './useCreatePollLimits';
import type {LangPackKey} from '@lib/langPack';
import smoothScrollBehavior from '@helpers/dom/smoothScrollBehavior';


type CreatePollValidationLimits = {
  maxDescriptionLength: number;
  maxExplanationLength: number;
  maxOptionLength: number;
  maxOptions: number;
  maxQuestionLength: number;
};

/** What to tell the user, or `true` when the field at fault says it itself. Empty options are no obstacle: `getFinalPayload` drops them */
export const getPollProblem = (store: CreatePollStore, limits: CreatePollValidationLimits): LangPackKey | true | undefined => {
  if(!store.question.trim()) return 'NewPoll.QuestionNeeded';
  if(store.question.length > limits.maxQuestionLength) return true;
  if(store.description.length > limits.maxDescriptionLength) return true;

  const options = store.pollOptions.filter(checkOptionHasValue);
  if(options.length < 2) return 'NewPoll.OptionsNeeded';
  if(options.some((option) => !option.text.trim())) return 'NewPoll.OptionTextNeeded';
  if(options.length > limits.maxOptions) return true;
  if(options.some((option) => option.text.length > limits.maxOptionLength)) return true;
  if(new Set(options.map((option) => option.text.trim())).size !== options.length) return true;
  if(store.hasCorrectAnswer && !options.some((option) => option.checked)) return 'NewPoll.CorrectOptionNeeded';
  if(store.hasCorrectAnswer && store.explanation.length > limits.maxExplanationLength) return true;

  if(
    options.some((option) => option.attachment?.type === 'pending') ||
    store.descriptionAttachment?.type === 'pending' ||
    store.explanationAttachment?.type === 'pending'
  ) return 'NewPoll.MediaUploading';
};

export const usePollProblem = () => {
  const {store} = useCreatePollContext();
  const {maxOptions, maxQuestionLength, maxDescriptionLength, maxOptionLength, maxExplanationLength} = useCreatePollLimits();

  return createMemo(() => getPollProblem(store, {
    maxDescriptionLength: maxDescriptionLength(),
    maxExplanationLength: maxExplanationLength(),
    maxOptionLength: maxOptionLength(),
    maxOptions: maxOptions(),
    maxQuestionLength: maxQuestionLength()
  }));
};

/**
 * How many options the user may still add, the way the caption under the options section counts
 * them: the trailing option is the empty one being typed into, so it is not spent yet.
 */
export const useVisibleOptionsLeft = () => {
  const {store} = useCreatePollContext();
  const {maxOptions} = useCreatePollLimits();

  return createMemo(() => {
    if(store.pollOptions.length === 2 && !checkOptionHasValue(store.pollOptions[0])) {
      return maxOptions();
    }

    return (
      Math.max(0, maxOptions() - store.pollOptions.length) +
      (store.pollOptions.length && checkOptionHasValue(lastItem(store.pollOptions)) ? 0 : 1)
    );
  });
};

export const validateCountryRestriction = (
  store: CreatePollStore,
  isBroadcast: boolean,
  onError: () => void,
  countriesElement?: HTMLElement
) => {
  if(!isBroadcast || !store.limitByCountry || store.countriesIso2.length) return true;

  onError();
  countriesElement?.scrollIntoView({behavior: smoothScrollBehavior(), block: 'center'});
  return false;
};

export const validateEndTime = (store: CreatePollStore) => (
  !store.durationLimited || store.timeLimit?.type !== 'timestamp' || !refuseScheduleTimeInPast(store.timeLimit.timestamp)
);

const finalizeAttachment = (attachment: AttachedMedia | undefined): FinalizedAttachedMedia | undefined => {
  if(!attachment || attachment.type === 'pending') return undefined;
  return attachment;
};

const finalizeBodyAttachment = (attachment: AttachedMedia | undefined): FinalizedAttachedMedia | undefined => {
  const finalized = finalizeAttachment(attachment);
  return finalized?.type === 'link' ? undefined : finalized;
};

export const getFinalPayload = (context: CreatePollContextValue): CreatePollPayload => {
  const {store, isBroadcast} = context;

  const cloned = structuredClone(unwrap(store));

  if(isBroadcast()) {
    cloned.allowAddingOptions = false;
    cloned.showWhoVoted = false;
  } else {
    cloned.restrictToSubscribers = false;
    cloned.limitByCountry = false;
    cloned.countriesIso2 = [];
  }

  if(!cloned.limitByCountry) cloned.countriesIso2 = [];

  if(cloned.hasCorrectAnswer || !cloned.showWhoVoted) {
    cloned.allowAddingOptions = false;
  }

  if(!cloned.durationLimited) {
    cloned.timeLimit = undefined;
  }

  if(cloned.pollOptions.length && !checkOptionHasValue(lastItem(cloned.pollOptions))) {
    cloned.pollOptions.pop();
  }

  const {descriptionAttachment, explanationAttachment, pollOptions, ...rest} = cloned;

  return {
    ...rest,
    descriptionAttachment: finalizeBodyAttachment(descriptionAttachment),
    explanationAttachment: finalizeBodyAttachment(explanationAttachment),
    pollOptions: pollOptions.map(({attachment, ...option}) => ({
      ...option,
      attachment: finalizeAttachment(attachment)
    }))
  };
};

export const hasMeaningfulChanges = (store: CreatePollStore) => {
  return store.question !== '' ||
    store.description !== '' ||
    store.descriptionAttachment ||
    store.pollOptions.some((option) => option.text !== '' || option.attachment) ||
    store.restrictToSubscribers ||
    store.limitByCountry ||
    (store.hasCorrectAnswer && (store.explanation !== '' || store.explanationAttachment));
};

export const useSupportsMedia = () => {
  const {supportedMediaTypes, canEncodeVideo} = useCreatePollContext();
  return (mediaType: SupportedMediaType) => {
    if(!supportedMediaTypes().includes(mediaType)) return false;
    if(mediaType === 'video' || mediaType === 'gif') return canEncodeVideo();
    return true;
  };
};

export const checkOptionHasValue = (option: StorePollOption | undefined) => {
  return !!option?.text.trim() || !!option?.attachment;
};

/** The options with `lines` put after the one at `index`, as many as there is room for; the empty last one gives its place */
export const addPastedOptions = (options: StorePollOption[], index: number, lines: string[], maxOptions: number) => {
  const kept = options.length - 1 > index && !checkOptionHasValue(lastItem(options)) ? options.slice(0, -1) : options;
  const added = lines.slice(0, Math.max(0, maxOptions - kept.length)).map((text): StorePollOption => ({text, entities: []}));
  return {
    options: [...kept.slice(0, index + 1), ...added, ...kept.slice(index + 1)],
    lastAdded: index + added.length
  };
};

export const interactableClass = 'form-field-clickable';

export const createFormFieldClickHandler = (inputField: InputField) => (e: MouseEvent) => {
  const target = e.target;

  if(target instanceof HTMLElement && !target.closest(`.${interactableClass}`)) {
    inputField.input.focus();
  }
};
