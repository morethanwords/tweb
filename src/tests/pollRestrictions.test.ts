// @vitest-environment ./src/tests/domEnv.ts
import {AppPollsManager} from '@appManagers/appPollsManager';
import {CreatePollContextValue, CreatePollStore} from '@components/popups/createPoll/storeContext';
import {getFinalPayload, getPollProblem, validateCountryRestriction, validateEndTime} from '@components/popups/createPoll/utils';
import {MessageEntity, Poll, PollAnswer, PollAnswerVoters, PollResults} from '@layer';

const toastNew = vi.hoisted(() => {
  // * what the popups load as they are imported
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  return vi.fn();
});
vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew}));

// * full animations, so the scroll to the restriction glides
vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => true}}));

const makeStore = (overrides: Partial<CreatePollStore> = {}): CreatePollStore => ({
  question: 'Question',
  questionEntities: [],
  description: '',
  descriptionEntities: [],
  pollOptions: [{text: 'One', entities: []}, {text: 'Two', entities: []}],
  showWhoVoted: true,
  allowMultipleAnswers: false,
  allowAddingOptions: false,
  allowRevoting: true,
  shuffleOptions: false,
  hasCorrectAnswer: false,
  restrictToSubscribers: false,
  limitByCountry: false,
  countriesIso2: [],
  durationLimited: false,
  explanation: '',
  explanationEntities: [],
  hideResults: false,
  ...overrides
});

const makeContext = (store: CreatePollStore, isBroadcast: boolean): CreatePollContextValue => ({
  store: store as any,
  setStore: vi.fn() as any,
  isBroadcast: () => isBroadcast,
  supportedMediaTypes: () => [],
  canEncodeVideo: () => false
});

const makePoll = (): Poll.poll => ({
  _: 'poll',
  id: 1,
  pFlags: {},
  question: {_: 'textWithEntities', text: 'Question', entities: []},
  answers: [1, 2, 3].map((value) => ({
    _: 'pollAnswer',
    text: {_: 'textWithEntities', text: `Option ${value}`, entities: [] as MessageEntity[]},
    option: new Uint8Array([value])
  })),
  chosenIndexes: [0],
  correctIndexes: [1],
  hash: 1
});

const makeResults = (pFlags: PollResults.pollResults['pFlags']): PollResults.pollResults => ({
  _: 'pollResults',
  pFlags
});

const makeAnswerResult = (
  option: Uint8Array,
  voters: number,
  pFlags: PollAnswerVoters.pollAnswerVoters['pFlags'] = {}
): PollAnswerVoters.pollAnswerVoters => ({
  _: 'pollAnswerVoters',
  pFlags,
  option,
  voters
});

const LIMITS = {
  maxDescriptionLength: 2048,
  maxExplanationLength: 200,
  maxOptionLength: 100,
  maxOptions: 12,
  maxQuestionLength: 255
};

const makeOptions = (...texts: string[]) => texts.map((text) => ({text, entities: [] as MessageEntity[]}));

describe('what a poll lacks', () => {
  test.each<[string, Partial<CreatePollStore>, ReturnType<typeof getPollProblem>]>([
    ['nothing', {pollOptions: makeOptions('One', 'Two', '')}, undefined],
    ['nothing, with spaces in the field after the last option', {pollOptions: makeOptions('One', 'Two', ' ')}, undefined],
    ['a question', {question: ''}, 'NewPoll.QuestionNeeded'],
    ['a question of more than spaces', {question: '  '}, 'NewPoll.QuestionNeeded'],
    ['a second option', {pollOptions: makeOptions('One', '')}, 'NewPoll.OptionsNeeded'],
    ['a second option of more than spaces', {pollOptions: makeOptions('One', ' ')}, 'NewPoll.OptionsNeeded'],
    ['a second option, the first one skipped', {pollOptions: makeOptions('', 'Two', '')}, 'NewPoll.OptionsNeeded'],
    ['the text of an option with media', {pollOptions: [...makeOptions('One', 'Two'), {text: '', entities: [], attachment: {type: 'sticker', docId: '1'}}]}, 'NewPoll.OptionTextNeeded'],
    ['media that is ready', {descriptionAttachment: {type: 'pending'}}, 'NewPoll.MediaUploading'],
    ['the correct option', {hasCorrectAnswer: true}, 'NewPoll.CorrectOptionNeeded'],
    ['options that differ in more than a space', {pollOptions: makeOptions('One', 'One ')}, true],
    ['a shorter question', {question: 'a'.repeat(256)}, true],
    ['a shorter option', {pollOptions: makeOptions('One', 'a'.repeat(101))}, true]
  ])('%s', (_name, overrides, problem) => {
    expect(getPollProblem(makeStore(overrides), LIMITS)).toBe(problem);
  });

  test('an option left empty between the others is not sent', () => {
    const store = makeStore({pollOptions: makeOptions('One', '', 'Three', ' ')});
    expect(getPollProblem(store, LIMITS)).toBeUndefined();
    expect(getFinalPayload(makeContext(store, false)).pollOptions.map(({text}) => text)).toEqual(['One', 'Three']);
  });
});

describe('poll restrictions', () => {
  test('keeps Create enabled, then reports and scrolls to an empty country restriction', () => {
    const store = makeStore({limitByCountry: true});
    const onError = vi.fn();
    const scrollIntoView = vi.fn();

    expect(getPollProblem(store, LIMITS)).toBeUndefined();
    expect(validateCountryRestriction(
      store,
      true,
      onError,
      {scrollIntoView} as unknown as HTMLElement
    )).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    expect(scrollIntoView).toHaveBeenCalledWith({behavior: 'smooth', block: 'center'});
  });

  test('sends the question and the options without the spaces around them', () => {
    const payload = getFinalPayload(makeContext(makeStore({
      question: ' Question ',
      pollOptions: [
        {text: '  One', entities: [{_: 'messageEntityCustomEmoji', offset: 2, length: 3, document_id: 1}]},
        {text: 'Two ', entities: []}
      ]
    }), false));
    const parsed = (new AppPollsManager() as any).parseAllPollMarkdown(payload);

    expect(parsed.question.text).toBe('Question');
    expect(parsed.pollOptions).toEqual([
      {text: 'One', entities: [{_: 'messageEntityCustomEmoji', offset: 0, length: 3, document_id: 1}]},
      {text: 'Two', entities: []}
    ]);
  });

  test('serializes broadcast restrictions only while they are enabled and applicable', () => {
    const enabled = getFinalPayload(makeContext(makeStore({
      restrictToSubscribers: true,
      limitByCountry: true,
      countriesIso2: ['US', 'FT']
    }), true));
    const disabled = getFinalPayload(makeContext(makeStore({
      countriesIso2: ['US']
    }), true));
    const nonBroadcast = getFinalPayload(makeContext(makeStore({
      restrictToSubscribers: true,
      limitByCountry: true,
      countriesIso2: ['US']
    }), false));

    expect(enabled).toMatchObject({
      restrictToSubscribers: true,
      limitByCountry: true,
      countriesIso2: ['US', 'FT']
    });
    expect(disabled.countriesIso2).toEqual([]);
    expect(nonBroadcast).toMatchObject({
      restrictToSubscribers: false,
      limitByCountry: false,
      countriesIso2: []
    });
  });

  test('hides the results only until an end that is set', () => {
    const store = makeStore({hideResults: true, durationLimited: true, timeLimit: {type: 'duration', duration: 3600}});
    expect(getFinalPayload(makeContext(store, false)).hideResults).toBe(true);
    expect(getFinalPayload(makeContext({...store, durationLimited: false}, false)).hideResults).toBe(false);
  });

  test.each<[string, Partial<CreatePollStore>, boolean]>([
    ['an end still ahead', {durationLimited: true, timeLimit: {type: 'timestamp', timestamp: 1e10}}, true],
    ['an end that came while the poll was being written', {durationLimited: true, timeLimit: {type: 'timestamp', timestamp: 1000}}, false],
    ['a duration, counted from the sending', {durationLimited: true, timeLimit: {type: 'duration', duration: 60}}, true],
    ['a passed end that was switched off', {durationLimited: false, timeLimit: {type: 'timestamp', timestamp: 1000}}, true]
  ])('%s: the poll can be created: %s', (_name, overrides, expected) => {
    toastNew.mockClear();
    expect(validateEndTime(makeStore(overrides))).toBe(expected);
    expect(toastNew).toHaveBeenCalledTimes(expected ? 0 : 1);
  });

  test('merges sparse min results by option without losing full-result state', () => {
    const manager = new AppPollsManager();
    const poll = makePoll();
    const options = poll.answers.map((answer) => (answer as PollAnswer.pollAnswer).option);
    manager.results[poll.id] = {
      ...makeResults({can_view_stats: true, has_unread_votes: true}),
      results: [
        makeAnswerResult(options[0], 1, {chosen: true}),
        makeAnswerResult(options[1], 2, {correct: true}),
        makeAnswerResult(options[2], 3)
      ]
    };

    const results = manager.saveResults(poll, {
      ...makeResults({min: true}),
      results: [
        makeAnswerResult(options[2], 30, {chosen: true, correct: true}),
        makeAnswerResult(options[0], 10)
      ]
    });

    expect(results.results).toBeDefined();
    expect(results.results!.map(({voters}) => voters)).toEqual([10, 2, 30]);
    expect(results.results![0].pFlags.chosen).toBe(true);
    expect(results.results![1].pFlags.correct).toBe(true);
    expect(results.results![2].pFlags).toMatchObject({correct: true});
    expect(results.results![2].pFlags.chosen).toBeUndefined();
    expect(results.pFlags).toMatchObject({
      min: true,
      can_view_stats: true,
      has_unread_votes: true
    });
    expect(poll.chosenIndexes).toEqual([0]);
    expect(poll.correctIndexes).toEqual([1, 2]);
  });

  test('short results that come first name the answers by their options, and no vote of one\'s own', () => {
    const manager = new AppPollsManager();
    const poll = makePoll();
    manager.saveResults(poll, {
      ...makeResults({min: true}),
      results: [makeAnswerResult((poll.answers[2] as PollAnswer.pollAnswer).option, 1, {correct: true, chosen: true})]
    });

    expect(poll.correctIndexes).toEqual([2]);
    expect(poll.chosenIndexes).toEqual([]);
  });

  test('does not retain permission flags from an older full result', () => {
    const manager = new AppPollsManager();
    const poll = makePoll();
    manager.results[poll.id] = makeResults({can_view_stats: true, has_unread_votes: true});

    const results = manager.saveResults(poll, makeResults({}));

    expect(results.pFlags.can_view_stats).toBeUndefined();
    expect(results.pFlags.has_unread_votes).toBeUndefined();
  });
});
