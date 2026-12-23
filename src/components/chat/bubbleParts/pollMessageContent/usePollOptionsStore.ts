import {createComputed, untrack} from 'solid-js';
import {createStore, reconcile} from 'solid-js/store';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';
import {PollAnswer} from '@layer';
import {PollMessageContentProps} from './PollMessageContent';
import {shouldShufflePollOptions, shufflePollOptions} from './shuffle';

type UsePollOptionsStoreArgs = {
  props: PollMessageContentProps;
  userId: PeerId;
};

export function usePollOptionsStore({props, userId}: UsePollOptionsStoreArgs) {
  let initialOptions = props.poll.answers.filter(answer => answer._ === 'pollAnswer');

  if(shouldShufflePollOptions(props.poll)) {
    initialOptions = shufflePollOptions({
      options: initialOptions,
      userId,
      pollId: props.poll.id
    });
  }

  const [pollOptions, setPollOptions] = createStore<PollAnswer.pollAnswer[]>(initialOptions);
  const findOptionIndex = (option: Uint8Array) => pollOptions.findIndex((other) => compareUint8Arrays(other.option, option));

  createComputed(() => {
    const filteredOptions = props.poll.answers.filter(answer => answer._ === 'pollAnswer');

    filteredOptions.forEach((option) => {
      const idx = untrack(() => findOptionIndex(option.option));
      if(idx === -1) setPollOptions(untrack(() => pollOptions.length), option);
      else setPollOptions(idx, reconcile(option));
    });

    setPollOptions(prev =>
      prev.filter(option => filteredOptions.some(other => compareUint8Arrays(option.option, other.option)))
    );
  });

  return [pollOptions, setPollOptions, findOptionIndex] as const;
}
