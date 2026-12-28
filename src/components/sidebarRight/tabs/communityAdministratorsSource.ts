import type AppSelectPeers from '@components/appSelectPeers';
import isCommunityAdminCandidate
from '@appManagers/utils/communities/isAdminCandidate';
import createCommunityParticipantCandidatesLoader
from '@components/communities/createCommunityParticipantCandidatesLoader';
import createCommunityParticipantsLoader, {
  COMMUNITY_PARTICIPANTS_PAGE_SIZE
}
from '@components/communities/createCommunityParticipantsLoader';
import showPickUserPopup from '@components/popups/pickUser';
import type {ChannelParticipant} from '@layer';
import {createSelectorForTab} from './participantsSelector';
import type {
  AdministratorsSelectorOptions,
  AdministratorsSource,
  AdministratorsTab
} from './administratorsSource';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export default async function createCommunityAdministratorsSource(options: {
  tab: AdministratorsTab,
  communityId: ChatId
}): Promise<AdministratorsSource> {
  const {tab, communityId} = options;
  const canAddAdmins = await tab.managers.appCommunitiesManager.hasRights(
    communityId,
    'add_admins'
  );
  let selector: AppSelectPeers;

  return {
    canAddAdmins,
    createSelector: (selectorOptions: AdministratorsSelectorOptions) => {
      const loadParticipants = createCommunityParticipantsLoader({
        communityId,
        manager: tab.managers.appProfileManager,
        filter: (q) => ({_: 'channelParticipantsAdmins', q}),
        getParticipants: () => selector.participants,
        limit: COMMUNITY_PARTICIPANTS_PAGE_SIZE
      });
      const result = createSelectorForTab({
        ...selectorOptions,
        peerType: ['custom'],
        getMoreCustom: async(q, middleware) => await loadParticipants(q, middleware) ?? {result: [], isEnd: false}
      });
      selector = result.selector;
      return result;
    },
    openAddAdmin: (openPermissions) => {
      const loadCandidates = createCommunityParticipantCandidatesLoader({
        communityId,
        manager: tab.managers.appCommunitiesManager,
        limit: COMMUNITY_PARTICIPANTS_PAGE_SIZE
      });
      showPickUserPopup({
        titleLangKey: 'Administrators',
        peerType: ['custom'],
        exceptSelf: true,
        filterPeerTypeBy: isCommunityAdminCandidate,
        getMoreCustom: async(q, middleware) => await loadCandidates(q, middleware) ?? {result: [], isEnd: false},
        onSelect: (chosen) => {
          openPermissions(chosen[0].peerId);
        },
        placeholder: 'SearchPlaceholder'
      });
    },
    openPermissions: ({participantId, participant, onUpdated}) => {
      hotReloadGuard.tabs.openCommunityUserPermissionsTab(
        tab.slider,
        communityId,
        participantId,
        participant as ChannelParticipant,
        onUpdated
      );
    }
  };
}
