import type {ChannelParticipant, ChannelParticipantsFilter, ChatParticipant} from '@layer';
import type {AppManagers} from '@lib/managers';
import getParticipantPeerId
from '@appManagers/utils/chats/getParticipantPeerId';

export const COMMUNITY_PARTICIPANTS_PAGE_SIZE = 50;

export default function createCommunityParticipantsLoader(options: {
  communityId: ChatId,
  manager: AppManagers['appProfileManager'],
  filter: (query: string) => ChannelParticipantsFilter,
  /** The list's own: one removed from it since is not counted in the offset */
  getParticipants: () => Map<PeerId, ChannelParticipant | ChatParticipant>,
  limit?: number
}) {
  let query: string;
  const loadedIds: Set<PeerId> = new Set();
  const limit = options.limit ?? COMMUNITY_PARTICIPANTS_PAGE_SIZE;

  const getOffset = () => {
    const participants = options.getParticipants();
    return [...loadedIds].filter((participantId) => participants.has(participantId)).length;
  };

  return async(nextQuery: string, middleware: () => boolean) => {
    if(query !== nextQuery) {
      query = nextQuery;
      loadedIds.clear();
    }

    const result = await options.manager.getChannelParticipants({
      id: options.communityId,
      filter: options.filter(query),
      offset: getOffset(),
      limit
    });
    if(!middleware()) {
      return;
    }

    const participantIds = result.participants.map((participant) => {
      const participantId = getParticipantPeerId(participant);
      options.getParticipants().set(participantId, participant);
      loadedIds.add(participantId);
      return participantId;
    });
    return {
      result: participantIds,
      isEnd: getOffset() >= result.count || result.participants.length < limit
    };
  };
}
