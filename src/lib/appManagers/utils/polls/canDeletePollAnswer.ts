import type {Poll, PollAnswer} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';

export const POLL_ANSWER_DELETE_PERIOD_DEFAULT = 300;

export default function canDeletePollAnswer(options: {
  poll: Poll,
  answer: PollAnswer.pollAnswer,
  myId: PeerId,
  now: number,
  deletePeriod?: number
}) {
  const {poll, answer, myId, now, deletePeriod = POLL_ANSWER_DELETE_PERIOD_DEFAULT} = options;
  if(!answer?.date) {
    return false;
  }

  if(poll.pFlags.creator) {
    return true;
  }

  return !!answer.added_by &&
    getPeerId(answer.added_by) === myId &&
    (now - answer.date) < deletePeriod;
}
