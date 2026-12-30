import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import {createDelayed} from '@helpers/solid/createDelayed';
import {createMutation} from '@helpers/solid/createMutation';
import {wrapAsyncClickHandler} from '@helpers/wrapAsyncClickHandler';
import {Message} from '@layer';
import {isRegularPollMessage, parsePollVoteRestrictionError, PollVoteRestriction} from '@appManagers/utils/polls/pollVoteRestriction';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {Accessor} from 'solid-js';
import {unwrap} from 'solid-js/store';
import {NewOptionValues} from './utils';

function showAddOptionError(err: ApiError) {
  const type: string = err?.type ?? '';
  if(type === 'POLL_ANSWERS_TOO_MUCH') {
    toastNew({langPackKey: 'NewPoll.MaxOptions'});
  } else if(type === 'POLL_ANSWER_DUPLICATE') {
    toastNew({langPackKey: 'Chat.Poll.OptionDuplicate'});
  } else if(type.includes('POLL_CLOSE')) {
    toastNew({langPackKey: 'Chat.Poll.OptionClosed'});
  } else {
    toastError(err, 'add poll option error');
  }
}

type UsePollMutationsArgs = {
  getOverridenMessage: Accessor<Message.message>;
  isRegularSurface: Accessor<boolean>;
  isShowingResult: Accessor<boolean>;
  canShowAddOption: Accessor<boolean>;
  initialIdxFromShuffledIdx: (idx: number) => number;
  newOption: NewOptionValues;
  activeVoteRestriction: Accessor<PollVoteRestriction | undefined>;
  onVoteRestriction: (restriction?: PollVoteRestriction) => void;
  showVoteRestriction: (restriction: PollVoteRestriction) => void;
  onSuccess: () => void;
};

export function usePollMutations({
  getOverridenMessage,
  isRegularSurface,
  isShowingResult,
  canShowAddOption,
  initialIdxFromShuffledIdx,
  newOption,
  activeVoteRestriction,
  onVoteRestriction,
  showVoteRestriction,
  onSuccess
}: UsePollMutationsArgs) {
  const {rootScope} = useHotReloadGuard();

  const sendVoteMutation = createMutation(async(indexes: number[]) => {
    if(isShowingResult() || !indexes.length) return;

    const message = getOverridenMessage();
    if(message.media?._ !== 'messageMediaPoll' || !isRegularPollMessage(message, isRegularSurface())) return;

    const restriction = activeVoteRestriction();
    if(restriction) {
      showVoteRestriction(restriction);
      return;
    }

    const optionIndexes = indexes.map(initialIdxFromShuffledIdx).filter(idx => idx !== -1);

    try {
      await rootScope.managers.appPollsManager.sendVote(message, optionIndexes);
    } catch(error) {
      const restriction = parsePollVoteRestrictionError((error as ApiError)?.type);
      if(!restriction) throw error;

      onVoteRestriction(restriction);
      const activeRestriction = activeVoteRestriction();
      if(activeRestriction) showVoteRestriction(activeRestriction);
      return;
    }

    onVoteRestriction();
    onSuccess();
  });

  const wrappedSendVote = wrapAsyncClickHandler(sendVoteMutation.mutateAsync);

  const delayedSendVotePending = createDelayed(sendVoteMutation.isPending, false, value => value ? 100 : -1);

  const addOptionMutation = createMutation<void, ApiError>(async() => {
    const {text, entities, attachment} = unwrap(newOption);
    if(!text || attachment?.type === 'pending') return;
    const message = getOverridenMessage();
    if(!isRegularPollMessage(message, isRegularSurface())) return;

    const restriction = activeVoteRestriction();
    if(restriction) {
      showVoteRestriction(restriction);
      return;
    }

    if(!canShowAddOption()) return;
    try {
      await rootScope.managers.appPollsManager.addPollAnswer(
        message,
        {
          _: 'textWithEntities',
          text,
          entities
        },
        attachment
      );
    } catch(error) {
      const restriction = parsePollVoteRestrictionError((error as ApiError)?.type);
      if(!restriction) throw error;

      onVoteRestriction(restriction);
      const activeRestriction = activeVoteRestriction();
      if(activeRestriction) showVoteRestriction(activeRestriction);
      return;
    }

    onSuccess();
  }, {
    onError: showAddOptionError
  });

  const wrappedAddOption = wrapAsyncClickHandler(addOptionMutation.mutateAsync);

  return {
    sendVoteMutation,
    wrappedSendVote,
    delayedSendVotePending,
    addOptionMutation,
    wrappedAddOption
  };
}
