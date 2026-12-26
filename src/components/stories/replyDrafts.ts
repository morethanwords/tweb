import {Accessor, createEffect, createMemo, on, onCleanup} from 'solid-js';
import type ChatInput from '@components/chat/input';
import {DraftMessage} from '@layer';
import draftTextWithEntities from '@lib/richTextProcessor/draftTextWithEntities';

export type StoryReplyDrafts = Map<string, DraftMessage.draftMessage>;

/**
 * What is typed under a story answers that story alone: the next one shown gets the field with what was typed under it,
 * and the text is back with its own story, as on Android and iOS. `drafts` live as long as the viewer is open.
 */
export default function keepStoryReplies(options: {
  peerId: PeerId,
  storyId: Accessor<number>,
  input: Pick<ChatInput, 'setReplyTo' | 'getCurrentInputAsDraft' | 'setInputValue' | 'onTargetLeaving'>,
  drafts: StoryReplyDrafts
}) {
  const {input, drafts} = options;
  const storyId = createMemo(options.storyId);
  const getKey = (storyId: number) => options.peerId + '_' + storyId;
  let shown: number | undefined;
  const keep = () => {
    if(shown === undefined) return;
    const draft = input.getCurrentInputAsDraft();
    if(draft) drafts.set(getKey(shown), draft);
    else drafts.delete(getKey(shown));
  };

  createEffect(on(storyId, (storyId) => {
    const isNext = shown !== undefined;
    if(isNext) {
      // * a dictation puts its last words in before the field is read
      input.onTargetLeaving();
      keep();
    }

    shown = storyId;
    input.setReplyTo({replyToStoryId: storyId});
    // * first, as a draft the editor cannot take back leaves the field as it is
    if(isNext) input.setInputValue('', true, false);
    const draft = drafts.get(getKey(storyId));
    if(draft) input.setInputValue(draftTextWithEntities(draft), true, false, draft, draft.rich_message);
  }));

  // * the last cleanup added runs first: the input is still there to be read
  onCleanup(keep);
}
