import AppSelectPeers from '@components/appSelectPeers';
import confirmationPopup from '@components/confirmationPopup';
import showLimitPopup from '@components/popups/limit';
import toastError from '@components/toastError';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {wrapFormattedDuration} from '@components/wrappers/wrapDuration';
import deferredPromise from '@helpers/cancellablePromise';
import formatDuration from '@helpers/formatDuration';
import {getMiddleware} from '@helpers/middleware';
import type {Chat} from '@layer';
import {i18n, type LangPackKey} from '@lib/langPack';
import type {AppManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {getServerTime} from '@stores/serverTime';

const LIMIT_POPUPS: {[type in ErrorType]?: () => Promise<void>} = {
  CHANNELS_TOO_MUCH: showChannelsTooMuchPopup,
  CHANNELS_ADMIN_PUBLIC_TOO_MUCH: showPublicLinksTooMuchPopup
};

/** Rejects with nothing when the person closed the limit popup, or cancelled a confirmation of `getPromise`'s own */
export async function handleChannelsTooMuch(getPromise: () => Promise<any>) {
  try {
    return await getPromise();
  } catch(err) {
    const type = (err as ApiError | undefined)?.type;
    const showPopup = type && LIMIT_POPUPS[type];
    if(showPopup) {
      await showPopup();
      return handleChannelsTooMuch(getPromise);
    }

    throw err;
  }
}

/** The limit with the chats that use it up: resolves once `free` is done with the chosen ones, rejects with nothing when closed */
async function showChatsLimitPopup({type, sectionLangKey, buttonLangKey, getPeerIds, getSubtitle, free}: {
  type: 'channels' | 'links',
  sectionLangKey: LangPackKey,
  buttonLangKey: LangPackKey,
  getPeerIds: (managers: AppManagers) => Promise<PeerId[]>,
  getSubtitle: (peerId: PeerId, managers: AppManagers) => MaybePromise<HTMLElement>,
  free: (peerIds: PeerId[], managers: AppManagers) => Promise<void>
}) {
  const managers = bindManagersToSession(rootScope.managers);
  const peerIds = await getPeerIds(managers);
  const deferred = deferredPromise<void>();
  showLimitPopup(type, async(popup) => {
    const middlewareHelper = getMiddleware();
    popup.onCloseAfterTimeout(() => {
      deferred.reject();
      middlewareHelper.destroy();
    });
    const selector = new AppSelectPeers({
      middleware: middlewareHelper.get(),
      appendTo: popup.body,
      onChange: (value) => {
        if(!value) {
          mainButton.element?.replaceChildren(...mainButtonChildren);
          mainButton.callback = mainButtonCallback;
        } else if(value) {
          mainButton.element?.replaceChildren(i18n(buttonLangKey, [value]));
          mainButton.callback = async() => {
            try {
              await free(selector.getSelected() as PeerId[], managers);
            } catch(err) {
              if(err) toastError(err as ApiError, 'limit popup error', managers);
              throw err;
            }
            deferred.resolve();
          };
        }
      },
      onFirstRender: () => {
        popup.show();
        selector.checkForTriggers(); // ! due to zero height before mounting
        selector.scrollable.onAdditionalScroll?.();
      },
      multiSelect: true,
      noSearch: true,
      sectionNameLangPackKey: sectionLangKey,
      avatarSize: 'abitbigger',
      managers,
      peerType: [],
      getSubtitleForElement: (peerId) => getSubtitle(peerId, managers)
    });

    selector.scrollable.attachBorderListeners();

    selector.renderResultsFunc(peerIds);

    const mainButton = popup.buttons[0];
    const mainButtonChildren = [...(mainButton.element?.children ?? [])];
    const mainButtonCallback = mainButton.callback;
  });

  return deferred;
}

export function showChannelsTooMuchPopup() {
  const datesMap = new Map<PeerId, number>();
  return showChatsLimitPopup({
    type: 'channels',
    sectionLangKey: 'LeastActiveCommunities',
    buttonLangKey: 'LeaveCommunities',
    getPeerIds: async(managers) => {
      const inactiveChannels = await managers.appChatsManager.getInactiveChannels();
      inactiveChannels.forEach(({id, date}) => datesMap.set(id.toPeerId(true), date));
      return [...datesMap.keys()];
    },
    getSubtitle: async(peerId, managers) => {
      const duration = getServerTime() - (datesMap.get(peerId) ?? 0);
      return i18n('InactiveChannel', [
        await managers.appPeersManager.isBroadcast(peerId) ?
          i18n('InactiveChannel.Broadcast') :
          i18n('InactiveChannel.Group'),
        wrapFormattedDuration(formatDuration(duration, 1))
      ]);
    },
    free: async(peerIds, managers) => {
      for(const peerId of peerIds) {
        await managers.appChatsManager.leave(peerId.toChatId());
      }
    }
  });
}

export function showPublicLinksTooMuchPopup() {
  const chats = new Map<PeerId, Chat.channel>();
  const getLink = (peerId: PeerId) => 't.me/' + getPeerActiveUsernames(chats.get(peerId)!)[0];
  return showChatsLimitPopup({
    type: 'links',
    sectionLangKey: 'YourPublicCommunities',
    buttonLangKey: 'RevokeLinks',
    getPeerIds: async(managers) => {
      for(const chat of await managers.appChatsManager.getAdminedPublicChannels({})) {
        if(getPeerActiveUsernames(chat).length) chats.set(chat.id.toPeerId(true), chat as Chat.channel);
      }
      return [...chats.keys()];
    },
    getSubtitle: (peerId) => <span>{getLink(peerId)}</span> as HTMLElement,
    free: async(peerIds, managers) => {
      const areChannels = peerIds.every((peerId) => chats.get(peerId)!.pFlags.broadcast);
      const isOne = peerIds.length === 1;
      await confirmationPopup({
        titleLangKey: 'RevokeLinks',
        titleLangArgs: [peerIds.length],
        descriptionLangKey: isOne ?
          (areChannels ? 'RevokeLinkAlertChannel' : 'RevokeLinkAlert') :
          (areChannels ? 'RevokeLinksAlertChannel' : 'RevokeLinksAlert'),
        descriptionLangArgs: isOne ? [getLink(peerIds[0]), await wrapPeerTitle({peerId: peerIds[0]})] : undefined,
        button: {langKey: 'RevokeButton', isDanger: true}
      });

      for(const peerId of peerIds) {
        await managers.appChatsManager.makeChannelPrivate(peerId.toChatId());
      }
    }
  });
}
