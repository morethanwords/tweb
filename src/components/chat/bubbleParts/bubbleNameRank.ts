import {MemberTagBadge, makeMemberTagPressable, wrapMemberTag} from '@components/wrappers/participantRank';

export type BubbleNameRank = MemberTagBadge;

export default function createBubbleNameRank(rank: BubbleNameRank) {
  const span = wrapMemberTag(rank);
  span.classList.add('bubble-name-rank');
  if(rank.role) {
    span.classList.add('is-member-tag');
    makeMemberTagPressable(span);
  }

  return span;
}
