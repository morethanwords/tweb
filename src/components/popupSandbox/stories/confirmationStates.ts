import type {PeerType} from '@appManagers/appPeersManager';
import type {Message} from '@layer';
import {defineScreenshotStories as defineStories, PopupStory} from '../registry';
import type {PopupStoryContext, StoryPeerKind} from '../context';
import {groupChat, makeMessage} from '../fixtures';

type DeleteDialogState = {
  id: string,
  title: string,
  kind: StoryPeerKind,
  peerType: PeerType,
  canDelete?: boolean,
  threadId?: (ctx: PopupStoryContext) => number,
  saved?: boolean,
  // * made up of the chosen peer: a topic, a channel's direct messages it may not have
  fixtureOnly?: boolean
};

const deleteDialogStories = ([
  {id: 'deleteDialog/channelMember', title: 'Leave channel — not its owner', kind: 'channel', peerType: 'channel'},
  {id: 'deleteDialog/supergroupOwner', title: 'Delete group — its owner', kind: 'supergroup', peerType: 'megagroup', canDelete: true},
  {id: 'deleteDialog/supergroupMember', title: 'Leave group', kind: 'supergroup', peerType: 'megagroup'},
  {id: 'deleteDialog/topic', title: 'Delete a topic', kind: 'supergroup', peerType: 'megagroup', threadId: () => 2, fixtureOnly: true},
  {id: 'deleteDialog/monoforum', title: 'Leave a channel\'s direct messages', kind: 'channel', peerType: 'monoforum', fixtureOnly: true},
  {id: 'deleteDialog/saved', title: 'Delete Saved Messages', kind: 'self', peerType: 'saved'},
  {id: 'deleteDialog/savedDialog', title: 'Delete a chat from Saved Messages', kind: 'self', peerType: 'savedDialog',
    threadId: (ctx) => ctx.peer('private'), saved: true}
] as DeleteDialogState[]).map((state): Omit<PopupStory, 'group'> => ({
  id: state.id,
  title: state.title,
  fixtureOnly: state.fixtureOnly,
  managers: {
    appPeersManager: {isSavedDialog: () => !!state.saved},
    appChatsManager: {hasRights: () => !!state.canDelete}
  },
  open: async(ctx) => {
    const {default: showDeleteDialogPopup} = await import('@components/popups/deleteDialog');
    showDeleteDialogPopup(ctx.peer(state.kind), state.peerType, undefined, state.threadId?.(ctx));
  }
}));

type DeleteMessagesState = {
  id: string,
  title: string,
  kind: StoryPeerKind,
  count: number,
  bot?: boolean,
  megagroup?: boolean,
  canDeleteInGroup?: boolean,
  message?: (ctx: PopupStoryContext, index: number) => Message.message
};

const outgoing = (ctx: PopupStoryContext, kind: StoryPeerKind, index: number) => makeMessage({
  ...ctx.message(kind),
  mid: ctx.mid(kind) + index,
  pFlags: {out: true},
  fromId: ctx.peer('self')
} as any);

const dice = (ctx: PopupStoryContext, index: number) => makeMessage({
  ...ctx.message('private'),
  mid: ctx.mid('private') + index,
  media: {_: 'messageMediaDice', value: 6, emoticon: '🎲'}
} as any);

const deleteMessagesStories = ([
  {id: 'deleteMessages/few', title: 'Delete messages — several, private chat', kind: 'private', count: 3},
  {id: 'deleteMessages/bot', title: 'Delete a message — chat with a bot', kind: 'bot', count: 1, bot: true},
  {id: 'deleteMessages/botFew', title: 'Delete messages — several, chat with a bot', kind: 'bot', count: 2, bot: true},
  {id: 'deleteMessages/supergroup', title: 'Delete own message — supergroup', kind: 'supergroup', count: 1, megagroup: true,
    message: (ctx, index) => outgoing(ctx, 'supergroup', index)},
  {id: 'deleteMessages/supergroupFew', title: 'Delete own messages — several, supergroup', kind: 'supergroup', count: 2,
    megagroup: true, message: (ctx, index) => outgoing(ctx, 'supergroup', index)},
  {id: 'deleteMessages/diceOnly', title: 'Delete a dice — only for me', kind: 'private', count: 1,
    message: (ctx, index) => dice(ctx, index)},
  {id: 'deleteMessages/diceFew', title: 'Delete dice — several, only for me', kind: 'private', count: 2,
    message: (ctx, index) => dice(ctx, index)},
  {id: 'deleteMessages/mixed', title: 'Delete messages — some can be deleted for both', kind: 'private', count: 2,
    message: (ctx, index) => index ? dice(ctx, index) : ctx.message('private')},
  {id: 'deleteMessages/groupSome', title: 'Delete messages — basic group, some of them mine', kind: 'group', count: 2,
    canDeleteInGroup: false, message: (ctx, index) => index ? outgoing(ctx, 'group', index) : makeMessage({
      ...ctx.message('private'), peerId: ctx.peer('group'), mid: ctx.mid('private') + index
    } as any)},
  {id: 'deleteMessages/giveaway', title: 'Delete a running giveaway — channel', kind: 'channel', count: 1,
    message: (ctx) => makeMessage({
      ...ctx.message('channel'),
      media: {
        _: 'messageMediaGiveaway',
        pFlags: {},
        channels: [ctx.peer('channel').toChatId()],
        quantity: 10,
        months: 3,
        until_date: Math.floor(Date.now() / 1000) + 86400 * 7
      }
    } as any)}
] as DeleteMessagesState[]).map((state): Omit<PopupStory, 'group'> => {
  const getMessages = (ctx: PopupStoryContext) => Array.from({length: state.count}, (_, index) => {
    return state.message ? state.message(ctx, index) : makeMessage({...ctx.message(state.kind), mid: ctx.mid(state.kind) + index} as any);
  });

  return {
    id: state.id,
    title: state.title,
    fixtureOnly: true,
    managers: (ctx) => {
      const messages = getMessages(ctx);
      return {
        appPeersManager: {isBot: () => !!state.bot, isMegagroup: () => !!state.megagroup},
        appChatsManager: {
          hasRights: () => state.canDeleteInGroup ?? true,
          // * the popup reads the rights off the chat itself
          ...(state.canDeleteInGroup === false && {getChat: () => ({...groupChat, pFlags: {}, admin_rights: undefined})})
        },
        appMessagesManager: {getMessageByPeer: (peerId: PeerId, mid: number) => messages.find((message) => message.mid === mid)}
      };
    },
    open: async(ctx) => {
      const [{default: showDeleteMessagesPopup}, {ChatType}] = await Promise.all([
        import('@components/popups/deleteMessages'),
        import('@components/chat/chatType')
      ]);
      showDeleteMessagesPopup(ctx.peer(state.kind), getMessages(ctx).map((message) => message.mid!), ChatType.Chat);
    }
  };
});

defineStories('Confirmations', [
  ...deleteDialogStories,
  ...deleteMessagesStories,
  {
    id: 'unpinMessage/all',
    title: 'Unpin all messages',
    managers: {
      appPeersManager: {canPinMessage: () => true},
      appMessagesManager: {getPinnedMessagesCount: () => 5}
    },
    open: async(ctx) => {
      const {default: showPinMessagePopup} = await import('@components/popups/unpinMessage');
      showPinMessagePopup(ctx.peer('supergroup'), undefined!, true);
    }
  },
  {
    id: 'unpinMessage/hide',
    title: 'Hide pinned messages — no right to unpin',
    managers: {
      appPeersManager: {canPinMessage: () => false}
    },
    open: async(ctx) => {
      const {default: showPinMessagePopup} = await import('@components/popups/unpinMessage');
      showPinMessagePopup(ctx.peer('channel'), undefined!, true);
    }
  },
  {
    id: 'pinMessage/channel',
    title: 'Pin message — channel',
    managers: {
      appPeersManager: {canPinMessage: () => true},
      appChatsManager: {isBroadcast: () => true}
    },
    open: async(ctx) => {
      const {default: showPinMessagePopup} = await import('@components/popups/unpinMessage');
      showPinMessagePopup(ctx.peer('channel'), ctx.mid('channel'));
    }
  },
  {
    id: 'pinMessage/private',
    title: 'Pin message — private chat',
    managers: {
      appPeersManager: {canPinMessage: () => true}
    },
    open: async(ctx) => {
      const {default: showPinMessagePopup} = await import('@components/popups/unpinMessage');
      showPinMessagePopup(ctx.peer('private'), ctx.mid('private'));
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
