// @vitest-environment ./src/tests/domEnv.ts
import {expect, test, vi} from 'vitest';
import {createRoot, createSignal} from 'solid-js';
import keepStoryReplies, {StoryReplyDrafts} from '@components/stories/replyDrafts';
import {draftMessage} from '@/tests/helpers/drafts';

const PEER_ID = 1 as PeerId;

function makeField() {
  const field = {text: '', storyId: undefined as number | undefined};
  const input = {
    setReplyTo: vi.fn((replyTo: {replyToStoryId?: number}) => {field.storyId = replyTo.replyToStoryId;}),
    getCurrentInputAsDraft: () => field.text ?
      draftMessage({message: field.text}) :
      undefined,
    setInputValue: vi.fn((value: string | {text: string}) => {
      field.text = typeof(value) === 'string' ? value : value.text;
      return true;
    }),
    onTargetLeaving: vi.fn()
  };
  return {field, input};
}

function open(drafts: StoryReplyDrafts, firstStoryId = 1, peerId = PEER_ID) {
  const {field, input} = makeField();
  const [storyId, setStoryId] = createSignal(firstStoryId);
  const dispose = createRoot((dispose) => {
    keepStoryReplies({peerId, storyId, input: input as any, drafts});
    return dispose;
  });
  return {field, input, setStoryId, dispose};
}

test('a reply typed under one story never goes to the next, and is back with its own', () => {
  const {field, setStoryId, dispose} = open(new Map());
  expect(field.storyId).toBe(1);
  field.text = 'For the first';

  setStoryId(2);
  expect(field).toEqual({storyId: 2, text: ''});
  field.text = 'For the second';

  setStoryId(1);
  expect(field).toEqual({storyId: 1, text: 'For the first'});
  setStoryId(2);
  expect(field).toEqual({storyId: 2, text: 'For the second'});
  dispose();
});

test('the field is cleared for the next story even with nothing in it to send, as an empty list', () => {
  const {input, setStoryId, dispose} = open(new Map());
  expect(input.setInputValue).not.toHaveBeenCalled();
  setStoryId(2);
  expect(input.setInputValue).toHaveBeenCalledExactlyOnceWith('', true, false);
  dispose();
});

test('a draft that cannot be put back leaves nothing of the last story\'s in the field', () => {
  const {field, input, setStoryId, dispose} = open(new Map());
  field.text = 'For the first';
  setStoryId(2);
  field.text = 'For the second';
  const setInputValue = input.setInputValue.getMockImplementation()!;
  input.setInputValue.mockImplementation((value) => value ? false as true : setInputValue(value));
  setStoryId(1);
  expect(field).toEqual({storyId: 1, text: ''});
  dispose();
});

test('a reply that was sent does not come back', () => {
  const {field, setStoryId, dispose} = open(new Map());
  field.text = 'Sent';
  setStoryId(2);
  setStoryId(1);
  field.text = '';
  setStoryId(2);
  setStoryId(1);
  expect(field.text).toBe('');
  dispose();
});

test('the words of a dictation under way are kept with the story they were said to', () => {
  const {field, input, setStoryId, dispose} = open(new Map());
  input.onTargetLeaving.mockImplementationOnce(() => {field.text = 'Said';});
  setStoryId(2);
  expect(field.text).toBe('');
  setStoryId(1);
  expect(field.text).toBe('Said');
  dispose();
});

test('a field made anew while the viewer is open has the text of its peer\'s story', () => {
  const drafts: StoryReplyDrafts = new Map();
  const first = open(drafts);
  first.field.text = 'Kept';
  first.dispose();

  const other = open(drafts, 1, 2 as PeerId);
  expect(other.field.text).toBe('');
  other.dispose();

  const again = open(drafts);
  expect(again.field.text).toBe('Kept');
  again.dispose();
});
