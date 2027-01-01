import noop from '@helpers/noop';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type {PopupStoryContext} from '../context';
import {defineScreenshotStories as defineStories, getStory} from '../registry';
import {videoChatUsers} from '../fixtures';
import waitForElement, {clickInPopup, clickWhenShown, popupOpenedBy, waitForPopupText, waitForText} from '../waitForElement';
import {groupCallStory, inviteNonMembers} from './calls';

function videoChatInviteManagers(ctx: PopupStoryContext) {
  const {managers} = getStory('call/videoChatInvite')!;
  return typeof(managers) === 'function' ? managers(ctx) : managers;
}

defineStories('Calls', [
  groupCallStory('call/conference/title', 'Conference — default title and member states', {
    conference: 'verified',
    noTitle: true,
    noChat: true,
    selfHand: 'lowered',
    participantStates: true
  }),
  groupCallStory('call/groupCall/handRaisedMenu', 'Video chat — hand raised menu', {
    selfHand: 'raised',
    menuTarget: 'self'
  }),
  groupCallStory('call/conference/pendingInviteMenu', 'Conference — calling invite menu', {
    conference: 'verified',
    pendingInvites: true,
    menuTarget: 'pending'
  }),
  groupCallStory('call/groupCall/pinnedVideoMenu', 'Video chat — pinned video with screencast menu', {
    videos: 2,
    presentation: true,
    pinVideo: true,
    participantMenu: 'admin'
  }),
  groupCallStory('call/groupCall/unmutePeerMenu', 'Video chat — allow a muted member to speak', {
    participantStates: true,
    participantMenu: 'admin',
    menuTarget: 'forceMuted'
  }),
  groupCallStory('call/groupCall/unmuteForMeMenu', 'Video chat — unmute a member muted for you', {
    participantStates: true,
    participantMenu: 'member',
    menuTarget: 'mutedForMe'
  }),
  {
    id: 'call/conferenceInvitees',
    title: 'Invite people to a conference call',
    managers: (ctx) => ({
      appPeersManager: {isRegularUser: (peerId: PeerId) => peerId === ctx.peer('private')}
    }),
    open: async(ctx) => {
      const managers = bindManagersToSession(rootScope.managers), accountNumber = getCurrentAccount();
      const {default: pickConferenceInvitees} = await import('@components/groupCall/pickConferenceInvitees');
      const popup = await popupOpenedBy(() => {
        void pickConferenceInvitees({
          managers,
          accountNumber,
          excludePeerIds: [],
          occupiedSlots: 1,
          onInviteViaLink: noop
        });
      });
      await clickInPopup(popup!, `[data-peer-id="${ctx.peer('private')}"]`);
      if(popup) await waitForText(popup, 'ConferenceCall.Invite.Button');
    }
  },
  {
    id: 'call/videoChatAddToGroupAll',
    title: 'Video chat invite — add all non-members to the group',
    open: inviteNonMembers(2, true)
  },
  {
    id: 'call/videoChatInviteMembers',
    fixtureOnly: true,
    title: 'Invite members to a video chat — members section',
    managers: (ctx) => ({
      ...videoChatInviteManagers(ctx),
      appProfileManager: {
        getParticipants: () => ({
          _: 'channels.channelParticipants',
          count: 2,
          participants: [
            {_: 'channelParticipant', user_id: ctx.peer('private').toUserId(), date: 0},
            {_: 'channelParticipant', user_id: videoChatUsers[0].id, date: 0}
          ],
          chats: [],
          users: []
        })
      }
    }),
    open: async(ctx) => {
      await getStory('call/videoChatInvite')!.open(ctx);
      await waitForPopupText('VoiceChat.Invite.Members');
    }
  },
  {
    id: 'call/videoChatInviteSearch',
    fixtureOnly: true,
    title: 'Invite members to a video chat — search results',
    managers: (ctx) => ({
      ...videoChatInviteManagers(ctx),
      appUsersManager: {
        getContactsPeerIds: () => [ctx.peer('private'), videoChatUsers[0].id.toPeerId(false)]
      }
    }),
    open: async(ctx) => {
      await getStory('call/videoChatInvite')!.open(ctx);
      const input = await waitForElement<HTMLInputElement>('.popup.active .selector-search-input');
      if(input) {
        input.value = 'a';
        input.dispatchEvent(new Event('input', {bubbles: true}));
        const popup = input.closest('.popup');
        if(popup) await waitForText(popup, 'VoiceChat.Invite.SearchResults');
      }
    }
  },
  {
    id: 'call/inviteLinkListener',
    title: 'Video chat link — listener link',
    open: async(ctx) => {
      await getStory('call/inviteLinkSpeaker')!.open(ctx);
      await clickWhenShown('.popup.active .popup-forward-footer-option input[type="checkbox"]');
      await waitForPopupText('VoiceChat.InviteLink.CopyListenerLink');
    }
  }
]);

defineStories('Stories', [
  {
    id: 'story/upgradeQuality',
    title: 'Story — upgrade to HD quality',
    open: async() => {
      const {showStoryQualityUpgradePopup} = await import('@components/stories/quality');
      showStoryQualityUpgradePopup();
    }
  },
  {
    id: 'story/createAlbum',
    title: 'Story — create album',
    open: async(ctx) => {
      const {openCreateAlbumPopup} = await import('@components/stories/albums');
      void openCreateAlbumPopup(ctx.peer('self'));
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
