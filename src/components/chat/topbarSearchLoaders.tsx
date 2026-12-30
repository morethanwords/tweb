import {onCleanup} from 'solid-js';
import type {RequestHistoryOptions} from '@appManagers/appMessagesManager';
import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import {ChannelsChannelParticipants, Message, Reaction} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {createLoadableList} from '@helpers/solid/createLoadableList';
import {Middleware} from '@helpers/middleware';
import filterUnique from '@helpers/array/filterUnique';
import {NULL_PEER_ID} from '@appManagers/constants';
import RowTsx from '@components/rowTsx';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import {avatarNew} from '@components/avatarNew';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import getHistoryStorageKey, {getHistoryStorageType} from '@appManagers/utils/messages/getHistoryStorageKey';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export type SearchType = RequestHistoryOptions['hashtagType'];

export type TopbarSearchLoadOptions = {
  middleware: Middleware,
  rowsMiddleware: Middleware,
  peerId: PeerId,
  threadId?: number,
  monoforumThreadId?: PeerId,
  query: string,
  fromPeerId?: PeerId,
  reaction?: Reaction,
  searchType?: SearchType
};

const renderHistoryResult = ({rowsMiddleware, peerId, fromSavedDialog, messages, query, searchType}: TopbarSearchLoadOptions & {fromSavedDialog: boolean, messages: (Message.message | Message.messageService)[]}) => {
  const promises = messages.map(async(message) => {
    const showResultChat = searchType === 'my' && message.peerId !== rootScope.myId;
    const rowPeerId = showResultChat ? message.peerId : message.fromId;
    const showSavedSource = fromSavedDialog && !showResultChat;
    const savedPeerId = (message as Message.message).saved_peer_id;
    const loadPromises: Promise<any>[] = [];
    const {dom} = hotReloadGuard.appDialogsManager.addDialogAndSetLastMessage({
      peerId: showSavedSource ? rootScope.myId : (rowPeerId || peerId),
      container: false,
      avatarSize: 'abitbigger',
      meAsSaved: searchType === 'my',
      message,
      query,
      wrapOptions: {
        middleware: rowsMiddleware
      },
      loadPromises,
      threadId: showSavedSource ? (savedPeerId ? getPeerId(savedPeerId) : rootScope.myId) : undefined,
      autonomous: true
    });

    await Promise.all(loadPromises);
    return dom.containerEl;
  });

  return Promise.all(promises);
};

export const createSearchLoader = (options: TopbarSearchLoadOptions) => {
  const {middleware, peerId, threadId, query, fromPeerId, reaction, searchType, monoforumThreadId} = options;
  const fromSavedDialog = !!(peerId === rootScope.myId && threadId);
  const searchOptions: RequestHistoryOptions = {
    peerId: searchType === 'this' || !searchType ? peerId : NULL_PEER_ID,
    threadId: searchType === 'this' || !searchType ? threadId : undefined,
    monoforumThreadId,
    query,
    inputFilter: {_: 'inputMessagesFilterEmpty'},
    limit: 30,
    fromPeerId,
    savedReaction: reaction ? [reaction as Reaction.reactionEmoji] : undefined,
    isPublicHashtag: searchType === 'public',
    isCacheableSearch: !!searchType,
    hashtagType: searchType
  };

  // * once for the search, held by it: a page loaded on a scroll has no owner to give a release to, and kept the
  // * found list in the worker for good, so the same search later came back from it with nothing found since
  const key = getHistoryStorageKey({type: getHistoryStorageType(searchOptions), ...searchOptions});
  rootScope.managers.appMessagesManager.toggleHistoryKeySubscription(key, true);
  onCleanup(() => {
    rootScope.managers.appMessagesManager.toggleHistoryKeySubscription(key, false);
  });

  // * one page at a time, and again after one that failed, is the list's own (createLoadableList): a flag of the loader's
  // * own stayed set after a refused page, and no page came any more until the query changed
  let lastMessage: Message.message | Message.messageService | undefined, nextRate: number | undefined;
  const loadMore = async() => {
    const requestHistoryOptions: RequestHistoryOptions = {
      ...searchOptions,
      offsetId: lastMessage?.mid || 0,
      offsetPeerId: lastMessage?.peerId || NULL_PEER_ID,
      nextRate
    };

    const result = await rootScope.managers.appMessagesManager.getHistory(requestHistoryOptions);
    if(!middleware()) {
      return;
    }

    let messages: Message.message[];
    if(result.messages) {
      messages = result.messages as Message.message[];
      nextRate = result.nextRate;
    } else {
      messages = result.history.map((mid) => apiManagerProxy.getMessageByPeer(peerId, mid)) as Message.message[];
    }

    // * a page with nothing in it is the end: a search of all chats (a hashtag in my messages or in public posts) has
    // * no offset for the worker to mark its last page by, and the page after it asked from the start again
    const isPageEmpty = !messages.length;

    messages = messages.filter(Boolean);

    const rendered = await renderHistoryResult({...options, fromSavedDialog, messages});
    if(!middleware()) {
      return;
    }

    setF((value) => {
      value.values.push(...messages);
      value.count = result.count ?? value.values.length;
      lastMessage = messages[messages.length - 1];
      if(result.isEnd.top || isPageEmpty) {
        value.loadMore = undefined;
      }

      value.rendered.push(...rendered);
      return value;
    });
  };

  const [f, setF] = createLoadableList<Message.message | Message.messageService>({loadMore});
  return f;
};

export const createParticipantsLoader = (options: TopbarSearchLoadOptions) => {
  const {middleware, rowsMiddleware, peerId, query} = options;
  const limit = 30;
  let offset = 0;
  const loadMore = async() => {
    const result = await rootScope.managers.appProfileManager.getParticipants({
      id: peerId.toChatId(),
      filter: {_: 'channelParticipantsSearch', q: query},
      limit,
      offset,
      forMessagesSearch: true
    });
    if(!middleware()) {
      return;
    }

    // * the manager puts the group and me on top of every page they are not in: they are neither new rows nor a part
    // * of the server's offset
    const {values} = f();
    const peerIds = filterUnique(result.participants.map(getParticipantPeerId)).filter((peerId) => !values.includes(peerId));
    const promises = peerIds.map(async(peerId) => {
      const title = await wrapPeerTitle({peerId});
      const peer = apiManagerProxy.getPeer(peerId);
      const username = getPeerActiveUsernames(peer)[0];
      const size = 40;
      const avatar = avatarNew({peerId, size, middleware: rowsMiddleware});
      const row = wrapSolidComponent(() => (
        <RowTsx clickable class="topbar-search-left-sender">
          <RowTsx.Title>
          <span>
            <b>{title}</b> {username && <span class="secondary" dir="ltr">{`@${username}`}</span>}
          </span>
          </RowTsx.Title>
          <RowTsx.Media size="40">{avatar.node}</RowTsx.Media>
        </RowTsx>
      ), rowsMiddleware);
      await avatar.readyThumbPromise;

      return row;
    });

    const rendered = await Promise.all(promises);
    if(!middleware()) {
      return;
    }

    setF((value) => {
      value.values.push(...peerIds);
      value.count = (result as ChannelsChannelParticipants.channelsChannelParticipants).count ?? value.values.length;
      offset += limit;
      if(offset >= value.count || !peerIds.length) {
        value.loadMore = undefined;
      }

      value.rendered.push(...rendered);
      return value;
    });
  };

  const [f, setF] = createLoadableList<PeerId>({loadMore});
  return f;
};
