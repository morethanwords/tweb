import noop from '@helpers/noop';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import {defineScreenshotStories as defineStories, PopupStory} from '../registry';
import type {StoryPeerKind} from '../context';
import {clickWhenShown, openMenuWhenShown} from '../waitForElement';
import {openJoinAs} from './calls';

const conferenceJoinStories = ([
  ['one', 'one of them named', ['private'], 1],
  ['three', 'three of them named', ['private', 'bot', 'supergroup'], 3],
  ['many', 'many of them', ['private', 'bot', 'self', 'supergroup'], 12]
] as Array<[string, string, StoryPeerKind[], number]>).map(([state, what, kinds, count]): Omit<PopupStory, 'group'> => ({
  id: `call/conferenceJoin/${state}`,
  title: `Join a conference call — ${what} already in`,
  open: async(ctx) => {
    const {default: showConferenceJoinPopup} = await import('@components/call/conferenceJoinPopup');
    showConferenceJoinPopup({
      participantPeerIds: kinds.map((kind) => ctx.peer(kind)),
      participantsCount: count
    }).catch(noop);
  }
}));

const joinAsStories = ([
  ['create', 'Start a video chat as...', 'create', false],
  ['createLiveStream', 'Start a live stream as...', 'create', true],
  ['joinLiveStream', 'Join a live stream as...', 'join', true]
] as const).map(([state, title, context, isBroadcast]): Omit<PopupStory, 'group'> => ({
  id: `call/joinAs/${state}`,
  title,
  open: (ctx) => openJoinAs(ctx, context, isBroadcast)
}));

defineStories('Calls', [
  ...conferenceJoinStories,
  ...joinAsStories,
  {
    id: 'call/endVideoChat',
    title: 'End the video chat for everyone',
    open: async() => {
      const {default: requestGroupCallLeave} = await import('@components/groupCall/requestLeave');
      // Nothing to hang up in the sandbox: the popup only asks.
      const instance = {hangUp: () => Promise.resolve()} as unknown as GroupCallInstance;
      void requestGroupCallLeave(instance, true);
    }
  },
  {
    id: 'call/linkManage/menu',
    title: 'Call link — its menu',
    fixtureOnly: true,
    open: async() => {
      const {default: showCallLinkPopup} = await import('@components/call/callLinkPopup');
      showCallLinkPopup({link: 'https://t.me/call/sandbox-call-link', callId: '1', canManage: true});
      return openMenuWhenShown('.popup.active .btn-menu-toggle');
    }
  },
  {
    id: 'call/videoChatInvite',
    title: 'Invite members to a video chat',
    managers: {
      appChatsManager: {hasRights: () => true, isBroadcast: () => false}
    },
    open: async(ctx) => {
      // * the sandbox's, taken before the wait: a panel closed meanwhile has put the real ones back
      const managers = bindManagersToSession(rootScope.managers), accountNumber = getCurrentAccount();
      const {default: pickVideoChatInvitees} = await import('@components/groupCall/pickVideoChatInvitees');
      void pickVideoChatInvitees({
        managers,
        accountNumber,
        chatId: ctx.peer('supergroup').toChatId(),
        excludePeerIds: [],
        isAlive: () => true,
        invite: noop
      });
    }
  }
]);

defineStories('Live streams', [false, true].map((video) => ({
  id: video ? 'rtmp/record/video' : 'rtmp/record',
  title: video ? 'Record a live stream — with video' : 'Record a live stream',
  open: async() => {
    const {showRtmpRecordPopup} = await import('@components/rtmp/recordPopup');
    showRtmpRecordPopup(() => Promise.resolve());
    if(video) await clickWhenShown('.rtmp-record-popup.active input[type="checkbox"]');
  }
})));

if(import.meta.hot) import.meta.hot.accept();
