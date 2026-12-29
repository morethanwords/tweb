import lastItem from '@helpers/array/lastItem';
import {ChatInviteImporter, ExportedChatInvite, MessagesExportedChatInvites} from '@layer';
import type {Middleware} from '@helpers/middleware';
import type Scrollable from '@components/scrollable';
import {AppManagers} from '@lib/managers';
import {i18n, LangPackKey} from '@lib/langPack';
import lottieLoader from '@lib/lottie/lottieLoader';
import rootScope from '@lib/rootScope';
import hasRights from '@lib/appManagers/utils/chats/hasRights';
import apiManagerProxy from '@lib/apiManagerProxy';
import AppSelectPeers from '@components/appSelectPeers';
import {InviteLink} from '@components/sidebarLeft/tabs/inviteLink';
import {getServerTime} from '@stores/serverTime';

export type ChatInvite = ExportedChatInvite.chatInviteExported;

export type ChatInviteActions = {
  revokeLink: () => void,
  deleteLink: () => void,
  editLink: () => void
};

export function isActiveInvite(invite: ChatInvite) {
  if(invite.pFlags.revoked) {
    return false;
  }

  if(invite.expire_date && invite.expire_date <= getServerTime()) {
    return false;
  }

  if(invite.usage_limit && invite.usage_limit <= (invite.usage || 0)) {
    return false;
  }

  return true;
}

export class ChatInviteLink extends InviteLink {
  public subtitle: HTMLElement;

  constructor(public options: ConstructorParameters<typeof InviteLink>[0] & {
    actions: ChatInviteActions,
    withSubtitle?: boolean
  }) {
    super({
      ...options
    });

    if(options.withSubtitle) {
      this.subtitle = document.createElement('div');
      this.subtitle.classList.add('invite-link-subtitle', 'hide');
      this.container.append(this.subtitle);
    }
  }

  public setChatInvite(chatInvite: ChatInvite | string) {
    const isUsername = typeof(chatInvite) === 'string';
    const username = typeof(chatInvite) === 'string' ? chatInvite : undefined;
    this.setUrl(isUsername ? 't.me/' + username : chatInvite.link);

    if(this.subtitle) {
      if(!isUsername && chatInvite?.usage) {
        this.subtitle.replaceChildren(i18n('InviteLink.JoinedNew', [chatInvite.usage]));
      }

      this.subtitle.classList.toggle('hide', isUsername || !chatInvite?.usage);
    }

    let hasSomething: LangPackKey | undefined;
    if(!isUsername) {
      if(chatInvite.pFlags.revoked) {
        this.onButtonClick = () => this.options.actions.deleteLink();
        hasSomething = 'DeleteLink';
      } else if(!isActiveInvite(chatInvite)) {
        this.onButtonClick = () => this.options.actions.editLink();
        hasSomething = 'InviteLinks.Reactivate';
      }
    }

    if(!hasSomething) {
      hasSomething = 'ShareLink';
      this.onButtonClick = () => this.shareLink();
    }

    this.buttonText.replaceChildren(i18n(hasSomething));
  }
}

export function getImportersLoader({
  chatId,
  managers,
  link,
  requested,
  onCount
}: {
  chatId: ChatId,
  managers: AppManagers,
  link?: string,
  requested?: boolean,
  onCount?: (count: number) => void
}) {
  const importers: ChatInviteImporter[] = [];
  const importersMap: Map<PeerId, ChatInviteImporter> = new Map();
  let lastQuery = '';
  let revision = 0, resetRevision = 0;
  const reset = () => {
    resetRevision = ++revision;
    importers.length = 0;
    importersMap.clear();
  };

  const load: AppSelectPeers['getMoreCustom'] = async(q) => {
    if(lastQuery !== q) {
      reset();
      lastQuery = q;
    }

    const limit = 50;
    const lastImporter = importers[importers.length - 1];
    const startRevision = revision;
    const result = await managers.appChatInvitesManager.getChatInviteImporters({
      chatId,
      limit,
      link,
      requested,
      offsetDate: lastImporter?.date,
      offsetUserId: lastImporter?.user_id,
      q
    });

    if(resetRevision > startRevision) {
      return {result: [], isEnd: false};
    }

    importers.push(...result.importers);
    if(!q && revision === startRevision) {
      onCount?.(result.count);
    }

    return {
      result: result.importers.map((importer) => {
        const peerId = importer.user_id.toPeerId(false);
        importersMap.set(peerId, importer);
        return peerId;
      }),
      isEnd: result.importers.length < limit
    };
  };

  const deleteImporter = (peerId: PeerId) => {
    ++revision;
    const index = importers.findIndex((importer) => importer.user_id.toPeerId(false) === peerId);
    if(index !== -1) {
      importers.splice(index, 1);
    }

    importersMap.delete(peerId);
  };

  return {
    importers,
    importersMap,
    load,
    deleteImporter,
    reset
  };
}

/** Goes on with a list that has another one below it, as its own end comes near. `loadMore` resolves to whether that was all */
export function watchListEnd({list, scrollable, middleware, loadMore}: {
  list: HTMLElement,
  scrollable: Scrollable,
  middleware: Middleware,
  loadMore: () => Promise<boolean>
}) {
  const end = document.createElement('div');
  list.after(end);
  let loading = false;
  const observer = new IntersectionObserver((entries) => {
    if(loading || !lastItem(entries)?.isIntersecting) {
      return;
    }

    loading = true;
    loadMore().then((isEnd) => {
      loading = false;
      if(!middleware()) {
        return;
      }

      observer.unobserve(end);
      if(isEnd) {
        observer.disconnect();
        end.remove();
      } else {
        // Reobserve the sentinel so a short page that leaves it in range can trigger another load without a scroll.
        observer.observe(end);
      }
    }, () => {
      loading = false;
    });
  }, {root: scrollable.container, rootMargin: `0px 0px ${scrollable.onScrollOffset}px`});
  observer.observe(end);
  middleware.onDestroy(() => observer.disconnect());
}

const INVITES_PAGE_LIMIT = 50;

export function getChatInvitesLoader({
  chatId,
  adminId,
  managers
}: {
  chatId: ChatId,
  adminId?: UserId,
  managers: AppManagers
}) {
  type List = {offset?: ChatInvite, isEnd: boolean, revision: number};
  const lists: List[] = [{isEnd: false, revision: 0}, {isEnd: false, revision: 0}];
  const knownLinks: Set<string> = new Set();

  const remember = (link?: string) => {
    if(link) {
      knownLinks.add(link);
    }
  };

  const takePage = (revoked: boolean, page: MessagesExportedChatInvites) => {
    const list = lists[+revoked];
    const invites = page.invites.filter((invite): invite is ChatInvite => invite._ === 'chatInviteExported');
    const last = lastItem(invites);
    list.isEnd = page.invites.length < INVITES_PAGE_LIMIT || !last || last.link === list.offset?.link;
    list.offset = last ?? list.offset;
    return invites.filter((invite) => {
      if(knownLinks.has(invite.link)) {
        return false;
      }

      knownLinks.add(invite.link);
      return true;
    });
  };

  const loadMore = async(revoked: boolean): Promise<ChatInvite[] | undefined> => {
    const list = lists[+revoked];
    if(list.isEnd) {
      return;
    }

    const {offset, revision} = list;
    const page = await managers.appChatInvitesManager.getExportedChatInvites({
      chatId,
      adminId,
      revoked,
      limit: INVITES_PAGE_LIMIT,
      offsetDate: offset?.date,
      offsetLink: offset?.link
    });

    if(list.revision !== revision) {
      return;
    }

    return takePage(revoked, page);
  };

  const endRevoked = () => {
    const list = lists[1];
    ++list.revision;
    list.isEnd = true;
  };

  return {
    remember,
    takePage,
    loadMore,
    endRevoked,
    isEnd: (revoked: boolean) => lists[+revoked].isEnd
  };
}

export function getChatInviteLinksInitArgs(chatId: ChatId, adminId?: UserId) {
  return {
    animationData: !adminId && lottieLoader.loadAnimationFromURLManually('UtyanLinks'),
    invites: rootScope.managers.appChatInvitesManager.getExportedChatInvites({chatId, adminId, limit: INVITES_PAGE_LIMIT}),
    invitesRevoked: rootScope.managers.appChatInvitesManager.getExportedChatInvites({chatId, adminId, revoked: true, limit: INVITES_PAGE_LIMIT}),
    adminsInvites: !adminId && hasRights(apiManagerProxy.getChat(chatId), 'change_type') && rootScope.managers.appChatInvitesManager.getAdminsWithInvites(chatId),
    chatFull: rootScope.managers.appProfileManager.getChatFull(chatId)
  };
}
