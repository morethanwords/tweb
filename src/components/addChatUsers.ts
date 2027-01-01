import noop from '@helpers/noop';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {Chat, MissingInvitee, User} from '@layer';
import {FormatterArguments, LangPackKey, i18n, join} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import Button from '@components/button';
import {DelimiterWithText} from '@components/chat/giveaway';
import showPeerPopup, {PopupPeerButtonCallbackCheckboxes, PopupPeerCheckboxOptions} from '@components/popups/peer';
import showPickUserPopup from '@components/popups/pickUser';
import SidebarSlider from '@components/slider';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import getAddMembersErrorLangKey from '@components/addMembersErrorLangKey';
import {showSpamLimit} from '@components/showSendError';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import apiManagerProxy from '@lib/apiManagerProxy';
import type {AppManagers} from '@lib/managers';
import hasRights from '@appManagers/utils/chats/hasRights';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import getBotAdminRightsForChat from '@appManagers/utils/bots/getBotAdminRightsForChat';
import confirmationPopup from '@components/confirmationPopup';
import {openBotAdminEditor} from '@components/popups/addBotToChat';
import PaidMessagesInterceptor, {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';

/**
 * Offer the chat's link to those the server would not add. `managers` are the account's the members
 * were added on - a call's, say -, else the tab's account at the call
 */
export async function handleMissingInvitees(
  chatId: ChatId,
  missingInvitees: MissingInvitee[],
  managers: AppManagers = bindManagersToSession(rootScope.managers),
  /** whether whoever asked is still there: when not, nothing is opened or sent */
  isLive: () => boolean = () => true
) {
  if(!missingInvitees.length) {
    return;
  }

  // * a toast would stand over the next account
  const canShow = () => isLive() && !isSessionLeaving(getManagersSession(managers));

  let canShareLink: boolean, inviteLink: string;
  try {
    canShareLink = await managers.appChatsManager.hasRights(chatId, 'invite_links');
    if(canShareLink) inviteLink = await managers.appProfileManager.getChatInviteLink(chatId);
  } catch(err) {
    // * no link, nothing to offer, but it is said
    if(canShow()) {
      toastError(err as ApiError, 'chat invite link failed');
    }

    return;
  }

  if(!canShow()) return;

  const premiumRequireIds: Set<PeerId> = new Set();
  const canInviteAsPremiumIds: Set<PeerId> = new Set();
  const missingInviteeIds = missingInvitees.map((invitee) => {
    const peerId = invitee.user_id.toPeerId(false);
    if(invitee.pFlags.premium_required_for_pm) {
      premiumRequireIds.add(peerId);
    }

    if(invitee.pFlags.premium_would_allow_invite) {
      canInviteAsPremiumIds.add(peerId);
    }

    return peerId;
  });

  const hasPremiumSection = canInviteAsPremiumIds.size > 0;

  const cantSendMessages = premiumRequireIds.size === missingInviteeIds.length;
  // * those only the link would bring are still named, with nothing to choose or send, as in tdesktop
  const cantShareLink = !canShareLink && !(cantSendMessages && hasPremiumSection);

  // * the number is there again at the end: a language with one plural form names both the person and the number, and
  // * there a bare %d beside %2$s takes what comes after the name
  const getPeopleArgs = async(peerIds: PeerId[]): Promise<FormatterArguments> => [
    peerIds.length,
    peerIds.length > 1 ? peerIds.length : await wrapPeerTitle({peerId: peerIds[0], onlyFirstName: true}),
    peerIds.length
  ];
  const [peopleArgs, premiumArgs, isBroadcast] = await Promise.all([
    getPeopleArgs(missingInviteeIds),
    hasPremiumSection ? getPeopleArgs([...canInviteAsPremiumIds]) : undefined,
    cantShareLink && managers.appChatsManager.isBroadcast(chatId)
  ]);

  if(!canShow()) return;

  const onPremiumClick = () => {
    hotReloadGuard.showPremiumPopup();
    popup.hide();
  };

  let footerButton!: HTMLElement;
  const onCountUpdate = (count: number) => {
    // The initial selection fires onChange before the footer mounts. Its count is applied again below.
    footerButton?.replaceChildren(i18n(cantSendMessages ? 'InviteViaLink.Premium.Subscribe' : (count ? 'InviteViaLink.Send' : 'InviteViaLink.Skip')));
  };
  const initial = cantShareLink ? [] : missingInviteeIds.filter((peerId) => !premiumRequireIds.has(peerId));
  const linkTitleLangKey: LangPackKey = cantShareLink ? 'InviteViaLink.CantShare.Title' : 'InviteViaLink.Title';
  const popup = showPickUserPopup(
    {
      peerType: ['custom'],
      getMoreCustom: async() => ({result: missingInviteeIds, isEnd: true}),
      onSelect: async(chosen) => {
        const peerIds = chosen.map((c) => c.peerId);
        if(!isLive()) return;
        if(cantSendMessages) {
          onPremiumClick();
          return;
        }

        if(!peerIds.length) {
          return;
        }

        const payments = await PaidMessagesInterceptor.prepareStarsForPeers(peerIds, managers);
        if(!isLive()) return;
        // * nothing went to anyone: the offer stays, and those who charge can be left out of it
        if(payments === PAYMENT_REJECTED) throw new Error('the price was declined');

        peerIds.forEach((peerId) => {
          managers.appMessagesManager.sendText({
            peerId,
            text: inviteLink,
            confirmedPaymentResult: payments.get(peerId)
          });
        });

        toastNew({
          langPackKey: 'InviteViaLink.LinkShared',
          langPackArguments: await getPeopleArgs(peerIds)
        });
      },
      onChange: onCountUpdate,
      multiSelect: !cantShareLink,
      titleLangKey: hasPremiumSection ? 'InviteViaLink.Premium' : linkTitleLangKey,
      initial,
      headerSearch: false,
      noSearch: true,
      footerButtonProps: {
        ref: (element) => footerButton = element,
        // * waited for, so that a declined price leaves the picker open
        callback: () => popup.finalize()
      },
      chatRightsActions: ['send_messages'],
      autoHeight: cantSendMessages && !cantShareLink,
      managers
    }
  );

  let cantShareText: HTMLElement | undefined;
  if(cantShareLink) {
    cantShareText = i18n(isBroadcast ? 'InviteViaLink.CantShareChannel' : 'InviteViaLink.CantShare', peopleArgs);
    if(popup.selector) popup.selector.freezed = true;
  } else {
    onCountUpdate(initial.length);
  }

  if(hasPremiumSection) {
    const container = document.createElement('div');
    container.classList.add('popup-add-members-premium-container');

    const subtitle = i18n('InviteViaLink.Premium.Subtitle', premiumArgs);
    subtitle.classList.add('popup-add-members-premium-subtitle');

    container.append(
      subtitle
    );

    if(!cantSendMessages) {
      const header = i18n(linkTitleLangKey);
      header.classList.add('popup-add-members-premium-header');

      const subtitle2 = cantShareText ?? i18n('InviteViaLink.Premium.Subtitle2');
      subtitle2.classList.add('popup-add-members-premium-subtitle');

      const premiumButton = Button(`btn-primary popup-gift-premium-confirm action-button shimmer`, {text: 'InviteViaLink.Premium.Subscribe'});
      attachClickEvent(premiumButton, onPremiumClick);

      container.append(
        premiumButton,
        ...(cantShareLink ? [] : [DelimiterWithText({langKey: 'PremiumOr'}) as HTMLElement]),
        header,
        subtitle2
      );
    } else {
      popup.selector?.list.remove();

      footerButton.classList.add('popup-gift-premium-confirm', 'action-button', 'shimmer');
    }

    popup.selector?.section.content.prepend(container);
  } else {
    const subtitle = cantShareText ?? i18n('InviteViaLink.Subtitle', peopleArgs);
    subtitle.classList.add('popup-add-members-subtitle');
    popup.selector?.section.content.prepend(subtitle);
  }
}

export function showAddMembersError(err: ApiError, isBroadcast: boolean) {
  if(err?.type === 'PEER_FLOOD') {
    showSpamLimit('AddMembersError.MutualContactsOnly');
    return;
  }

  const descriptionLangKey = getAddMembersErrorLangKey(err, isBroadcast);
  // * a 406 is explained by the server itself
  if(descriptionLangKey === 'Error.AnError' || err.code === 406) {
    toastError(err, 'add members error');
    return;
  }

  confirmationPopup({
    descriptionLangKey,
    button: {langKey: 'OK', isCancel: true}
  }).catch(noop);
}

export default async function addChatUsers({
  peerId,
  slider,
  skippable = false
}: {
  peerId: PeerId,
  slider: SidebarSlider,
  skippable?: boolean
}) {
  const managers = bindManagersToSession(rootScope.managers);
  const {appImManager} = hotReloadGuard;
  const openedIn = appImManager.chat.peerId;
  const id = peerId.toChatId();
  const isChannel = await managers.appChatsManager.isChannel(id);
  const isBroadcast = await managers.appChatsManager.isBroadcast(id);

  // * only a basic group's members are known in full; of an older version they may name one who has left
  const chatFull = await managers.appProfileManager.getCachedFullChat(id);
  const members = chatFull?._ === 'chatFull' && chatFull.participants._ === 'chatParticipants' ? chatFull.participants : undefined;
  const participants = members && members.version === (apiManagerProxy.getChat(id) as Chat.chat)?.version ? members.participants : [];

  const showConfirmation = async(peerIds: PeerId[], callback: (e: MouseEvent, checked?: PopupPeerButtonCallbackCheckboxes) => void) => {
    let titleLangKey: LangPackKey, titleLangArgs: FormatterArguments | undefined,
      descriptionLangKey: LangPackKey, descriptionLangArgs: FormatterArguments,
      checkboxes: PopupPeerCheckboxOptions[] | undefined;

    if(peerIds.length > 1) {
      const titles = await Promise.all(peerIds.map(async(peerId) => {
        const b = document.createElement('b');
        b.append(await wrapPeerTitle({peerId}));
        return b;
      }));
      titleLangKey = 'AddMembersAlertTitle';
      titleLangArgs = [i18n(isBroadcast ? 'Subscribers' : 'Members', [peerIds.length])];
      descriptionLangKey = 'AddMembersAlertCountText';
      descriptionLangArgs = [
        join(titles)
      ];

      if(!isChannel) {
        checkboxes = [{
          text: 'AddMembersForwardMessages',
          checked: true
        }];
      }
    } else {
      titleLangKey = 'AddOneMemberAlertTitle';
      descriptionLangKey = 'AddMembersAlertNamesText';
      const b = document.createElement('b');
      b.append(await wrapPeerTitle({peerId: peerIds[0]}));
      descriptionLangArgs = [b];

      if(!isChannel) {
        checkboxes = [{
          text: peerIds.length > 1 ? 'AddMembersForwardMessages' : 'AddOneMemberForwardMessages',
          textArgs: peerIds.length > 1 ? undefined : [await wrapPeerTitle({peerId: peerIds[0]})],
          checked: true
        }];
      }
    }

    descriptionLangArgs.push(await wrapPeerTitle({peerId}));

    showPeerPopup('popup-add-members', {
      peerId,
      titleLangKey,
      titleLangArgs,
      descriptionLangKey,
      descriptionLangArgs,
      buttons: [{
        langKey: 'Add',
        callback
      }],
      checkboxes
    });
  };

  // * every refusal is said, as tdesktop and Android do: a member nobody was told about was never added -
  // * but not what an account switch dropped (MIDDLEWARE), which is no refusal and is not this account's
  const onError = (err: ApiError) => {
    if(err?.type === 'MIDDLEWARE') {
      return;
    }

    showAddMembersError(err, isBroadcast);
  };

  // * a channel takes a bot as an admin only (the server would answer USER_BOT): nothing is sent, as in
  // * tdesktop, and one bot is offered to be made an admin where admins can be added
  const offerBotsAsAdmins = async(peerIds: PeerId[]) => {
    const chat = apiManagerProxy.getChat(id) as Chat.channel;
    if(peerIds.length !== 1 || !hasRights(chat, 'add_admins')) {
      toastNew({langPackKey: 'CantAddBotAsAdmin'});
      return;
    }

    try {
      await confirmationPopup({
        descriptionLangKey: 'CantAddBotAsAdmin',
        button: {langKey: 'SetAsAdmin'}
      });
    } catch{
      return;
    }

    const botId = peerIds[0].toUserId();
    const userFull = await managers.appProfileManager.getProfile(botId);
    await openBotAdminEditor({
      managers,
      chat,
      botId,
      rights: getBotAdminRightsForChat({chat, userFull, scope: 'channelAdmin'}) ?? {_: 'chatAdminRights', pFlags: {}}
    });
  };

  // * as in Android: a public channel is found by its name, its private link is not offered
  const chat = apiManagerProxy.getChat(id) as Chat.channel;
  const canInviteViaLink = hasRights(chat, 'invite_links') && !(isBroadcast && getPeerActiveUsernames(chat).length);

  const tab = slider.createTab(hotReloadGuard.tabs.AppAddMembersTab);
  if(!skippable) {
    // A forum profile can open on the left with a different chat in the middle.
    tab.openMiddleware = tab.middlewareHelper.get(() => appImManager.chat.peerId === openedIn || appImManager.chat.peerId === peerId);
    tab.listenerSetter.add(appImManager)('peer_changed', (chat) => {
      if(chat.peerId !== peerId) slider.closeTabIfOpen(tab);
    });
  }

  const openInviteLinks = () => slider.createTab(hotReloadGuard.tabs.AppChatInviteLinksTab).open({chatId: id});

  tab.open({
    type: 'channel',
    skippable,
    exceptSelf: true,
    lockedPeerIds: new Set(participants.map(getParticipantPeerId)),
    takeOut: (peerIds) => {
      if(!peerIds.length) return;

      if(isBroadcast && peerIds.some((peerId) => (apiManagerProxy.getUser(peerId.toUserId()) as User.user)?.pFlags?.bot)) {
        // * the button waits while it goes, so that a second press does not offer the bot again; the tab stays
        tab.payload.attachToPromise?.(offerBotsAsAdmins(peerIds).catch(onError).then(() => false));
        return false;
      }

      showConfirmation(peerIds, (e, checked) => {
        const promise = isChannel ?
          managers.appChatsManager.inviteToChannel(id, peerIds) :
          managers.appChatsManager.addChatUser(id, peerIds, checked?.size ? undefined : 0);
        promise.then((missingInvitees) => handleMissingInvitees(id, missingInvitees, managers), onError);
        tab.payload.attachToPromise?.(promise);
      });

      return false;
    },
    onInviteViaLink: canInviteViaLink ? openInviteLinks : undefined,
    title: isBroadcast ? 'ChannelAddSubscribers' : 'GroupAddMembers',
    placeholder: 'SendMessageTo'
  });
}
