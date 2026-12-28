import {Component, createSignal} from 'solid-js';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import createParticipantContextMenu from '@helpers/dom/createParticipantContextMenu';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import {Chat, ChatFull} from '@layer';
import hasRights from '@appManagers/utils/chats/hasRights';
import {i18n} from '@lib/langPack';
import toastError from '@components/toastError';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import addChatUsers from '@components/addChatUsers';
import AppSelectPeers from '@components/appSelectPeers';
import ButtonCorner from '@components/buttonCorner';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import Row from '@components/rowTsx';
import Section from '@components/section';
import {handleChannelsTooMuch} from '@components/popups/channelsTooMuch';
import {createSelectorForParticipants} from './participantsSelector';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import type {AppChatMembersTab} from '@components/solidJsTabs/tabs';

const ChatMembers: Component = () => {
  const [tab] = useSuperTab<typeof AppChatMembersTab>();
  const promiseCollector = usePromiseCollector();
  const chatId = tab.payload;

  let selector: AppSelectPeers;

  promiseCollector.collect((async() => {
    const chat = await tab.managers.appChatsManager.getChat(chatId) as Chat.channel | Chat.chat;
    const isBroadcast = await tab.managers.appChatsManager.isBroadcast(chatId);
    const channelFull = await tab.managers.appProfileManager.getChannelFull(chatId).catch(() => undefined);
    tab.container.classList.add('edit-peer-container', 'chat-members-container');
    tab.title.replaceChildren(i18n(isBroadcast ? 'PeerInfo.Subscribers' : 'GroupMembers'));

    const canAddMembers = hasRights(chat, 'invite_users');
    const addBtn = ButtonCorner({icon: 'addmember_filled', className: 'is-visible', ariaLabel: 'GroupAddMembers'});
    if(canAddMembers) tab.content.append(addBtn);

    attachClickEvent(addBtn, () => {
      addChatUsers({
        peerId: chatId.toPeerId(true),
        slider: tab.slider
      });
    }, {listenerSetter: tab.listenerSetter});

    // a channel object may come without the count
    const participantsCount = channelFull?.participants_count ?? (chat as Chat.chat).participants_count;
    const areHidden = !!channelFull?.pFlags?.participants_hidden;
    // the group has to be big enough to hide them, not to show them again
    const canHideMembers = !isBroadcast &&
      hasRights(chat, chat._ === 'chat' ? 'change_type' : 'ban_users') &&
      (
        areHidden ||
        participantsCount >= ((await tab.managers.apiManager.getAppConfig()).hidden_members_group_size_min || 0)
      );

    const {selector: _selector, loadPromise} = createSelectorForParticipants({
      appendTo: tab.content,
      managers: tab.managers,
      middleware: tab.middlewareHelper.get(),
      peerId: chatId.toPeerId(true),
      channelParticipantsUpdateFilter: (participant) => !!participant,
      onSelect: async(peerId) => {
        const {appImManager, appSidebarLeft, appSidebarRight} = hotReloadGuard;
        const {slider} = tab;
        if(slider !== appSidebarLeft) {
          // the right column keeps its tabs over the profile of the next chat, and the list is of the group being left;
          // a profile in a popup goes with it, and what is not saved there would be lost unasked
          const profile = appSidebarRight.sharedMediaTab;
          const closed = await (profile && slider.getHistory().includes(profile) ? slider.closeTabsUntilTab(profile) : slider.closeAllTabsNaturally());
          if(!closed) return;
        }

        appImManager.setInnerPeer({peerId});
      }
    });

    selector = _selector;

    if(canHideMembers) {
      const hiddenSignal = createSignal(areHidden);
      const [busy, setBusy] = createSignal(false);
      let confirmedHidden = areHidden;

      const onHiddenChange = (hidden: boolean) => {
        if(hidden === confirmedHidden) {
          return;
        }

        const previous = confirmedHidden;
        setBusy(true);
        handleChannelsTooMuch(() => tab.managers.appChatsManager.toggleParticipantsHidden(chatId, hidden))
        .then(() => {
          confirmedHidden = hidden;
        })
        .catch((err) => {
          if(err) toastError(err, 'toggleParticipantsHidden error', tab.managers);
          hiddenSignal[1](previous);
        })
        .finally(() => setBusy(false));
      };

      const section = wrapSolidComponent(() => (
        <Section noDelimiter caption="ChannelHideMembersInfo">
          <Row disabled={busy()}>
            <Row.Icon icon="hide" />
            <Row.CheckboxFieldToggle>
              <CheckboxFieldTsx
                disabled={busy()}
                signal={hiddenSignal}
                toggle
                onChange={onHiddenChange}
              />
            </Row.CheckboxFieldToggle>
            <Row.Title>{i18n('ChannelHideMembers')}</Row.Title>
          </Row>
        </Section>
      ), tab.middlewareHelper.get());

      const lastChild = selector.scrollable.container.lastElementChild;
      if(lastChild) {
        selector.scrollable.append(section, lastChild);
      } else {
        selector.scrollable.append(section);
      }
    }

    createParticipantContextMenu({
      chatId,
      listenTo: selector.scrollable.container,
      participants: selector.participants,
      slider: tab.slider,
      middleware: tab.middlewareHelper.get()
    });

    await loadPromise;
  })());

  return null;
};

export default ChatMembers;
