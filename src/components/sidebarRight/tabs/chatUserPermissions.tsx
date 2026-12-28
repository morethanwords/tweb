import {Component} from 'solid-js';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import toggleDisability from '@helpers/dom/toggleDisability';
import {ChannelParticipant, Chat, ChatAdminRights, ChatBannedRights, ChatParticipant} from '@layer';
import canEditAdmin from '@appManagers/utils/chats/canEditAdmin';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import {LangPackKey, i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import Button from '@components/button';
import confirmationPopup from '@components/confirmationPopup';
import {toastNew} from '@components/toast';
import InputField from '@components/inputField';
import Section from '@components/section';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {
  ChatAdministratorRights,
  ChatPermissions,
  createSolidTabState
} from '@components/sidebarRight/tabs/groupPermissions/sharedPermissions';
import {isParticipantAdmin, isParticipantCreator, participantAdminPredicates} from '@lib/appManagers/utils/chats/isParticipantAdmin';
import copy from '@helpers/object/copy';
import deepEqual from '@helpers/object/deepEqual';
import {handleChannelsTooMuch} from '@components/popups/channelsTooMuch';
import Row from '@components/rowTsx';
import formatDuration from '@helpers/formatDuration';
import {wrapFormattedDuration} from '@components/wrappers/wrapDuration';
import {ButtonMenuItemOptions} from '@components/buttonMenu';
import CheckboxField from '@components/checkboxField';
import {BANNED_RIGHTS_UNTIL_FOREVER} from '@lib/appManagers/constants';
import showDatePickerPopup from '@components/popups/datePicker';
import {formatDate, formatFullSentTime, MILLIS_IN_MINUTE, ONE_DAY} from '@helpers/date';
import {getServerTime, getServerTimeMs} from '@stores/serverTime';
import anchorCallback from '@helpers/dom/anchorCallback';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import type {AppUserPermissionsTab} from '@components/solidJsTabs/tabs';
import limitBotAdminRights from '@appManagers/utils/bots/limitBotAdminRights';
import attachAdminRightsCaption from './attachAdminRightsCaption';
import MemberTagEditor from '@components/memberTag/memberTagEditor';
import createMemberTagInputField from '@components/memberTag/memberTagField';
import {canEditMemberTag, canHaveMemberTags, cleanMemberTag, MemberTagRole} from '@appManagers/utils/chats/memberTag';
import appendPermissionsPeerDialog from './permissionsPeerDialog';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import showTransferOwnershipPopup, {getTransferTitleLangKey} from '@components/popups/transferOwnership';
import noop from '@helpers/noop';

const ChatUserPermissions: Component = () => {
  const [tab] = useSuperTab<typeof AppUserPermissionsTab>();
  if('communityId' in tab.payload) {
    return null;
  }

  const promiseCollector = usePromiseCollector();

  const {
    participant,
    chatId,
    userId,
    editingAdmin,
    initialAdminRights,
    existingAdminRights,
    addingBot
  } = tab.payload;

  let saveCallback: () => Promise<any>;
  const solidState = createSolidTabState<{
    rights: ChatAdminRights | ChatBannedRights,
    rank: string,
    addAsAdmin: boolean,
    processJoinRequests: boolean
  }>({
    tab,
    save: () => handleChannelsTooMuch(saveCallback),
    unsavedConfirmationProps: {},
    alwaysShowSave: !!(
      addingBot?.existingAdmin &&
      addingBot.sendStartAfterAdmin &&
      addingBot.startParam
    )
  });

  tab.header.append(solidState.saveIcon());

  promiseCollector.collect((async() => {
    tab.container.classList.add('edit-peer-container', 'user-permissions-container');

    const [chat, isChannel, isGroup, user] = await Promise.all([
      tab.managers.appChatsManager.getChat(chatId) as Promise<Chat.chat | Chat.channel>,
      tab.managers.appChatsManager.isChannel(chatId),
      tab.managers.appPeersManager.isAnyGroup(chatId.toPeerId(true)),
      tab.managers.appUsersManager.getUser(userId)
    ]);
    const isBroadcast = chat._ === 'channel' && !!chat.pFlags.broadcast;
    const isCreator = isParticipantCreator(participant);
    const isAdmin = isParticipantAdmin(participant);
    const _canEditAdmin = canEditAdmin(chat, participant as ChannelParticipant, rootScope.myId);
    let addAsAdmin = true;

    let goodTypes: (ChannelParticipant | ChatParticipant)['_'][];
    if(editingAdmin) {
      goodTypes = [...participantAdminPredicates];
    } else {
      goodTypes = [
        'channelParticipantBanned'
      ];
    }

    let confirmGuardBotChange: () => Promise<void>;
    let applyGuardBotChange: () => Promise<void>;
    let guardBotSection: HTMLElement;

    let chatPermissions: ChatPermissions;
    let administratorRights: ChatAdministratorRights;
    {
      let sectionContent!: HTMLElement, sectionTitle!: HTMLElement, sectionCaption!: HTMLElement;
      const section = wrapSolidComponent(() => (
        <Section
          name={editingAdmin ? 'EditAdminWhatCanDo' : 'UserRestrictionsCanDo'}
          caption={editingAdmin ? true : undefined}
          contentProps={{ref: (element) => sectionContent = element}}
          nameRef={(element) => sectionTitle = element}
          captionRef={(element) => sectionCaption = element}
        />
      ), tab.middlewareHelper.get());

      appendPermissionsPeerDialog({
        content: sectionContent,
        title: sectionTitle,
        userId,
        user,
        middleware: tab.middlewareHelper.get()
      });

      const participantRights = goodTypes.includes(participant._) ?
        (editingAdmin ?
          (participant as ChannelParticipant.channelParticipantAdmin).admin_rights :
          (participant as ChannelParticipant.channelParticipantBanned).banned_rights
        ) :
        undefined;

      const options: ConstructorParameters<typeof ChatAdministratorRights | typeof ChatPermissions>[0] = {
        chatId,
        listenerSetter: tab.listenerSetter,
        appendTo: sectionContent,
        participant: goodTypes.includes(participant._) ? participant as any : undefined,
        rights: editingAdmin ? initialAdminRights : undefined,
        chat,
        canEdit: _canEditAdmin,
        isBot: !!user?.pFlags.bot
      };

      if(editingAdmin) {
        options.onSomethingChanged = () => solidState.set({rights: p.takeOut()});
        const p = administratorRights = new ChatAdministratorRights(options);
        if(isAdmin) {
          solidState.setInitial({
            rights: copy(existingAdminRights || (isChannel ? participantRights : p.takeOut()))
          });
        }

        options.onSomethingChanged();

        attachAdminRightsCaption({
          caption: sectionCaption,
          permissions: p,
          canEdit: _canEditAdmin,
          listenerSetter: tab.listenerSetter
        });

        saveCallback = async() => {
          if(!_canEditAdmin) {
            return;
          }

          await confirmGuardBotChange?.();

          let rights = p.takeOut();
          if(addingBot && !addAsAdmin) {
            await tab.managers.appMessagesManager.addBotToChat(userId, chatId, addingBot.startParam);
            hotReloadGuard.appImManager.setInnerPeer({peerId: chatId.toPeerId(true)});
            return;
          }

          if(addingBot) {
            rights = limitBotAdminRights(chat, rights);
            if(!addingBot.existingAdmin) {
              await confirmationPopup({
                titleLangKey: 'AddBot',
                descriptionLangKey: isBroadcast ? 'BotAddAsAdminChannelConfirm' : 'BotAddAsAdminGroupConfirm',
                descriptionLangArgs: [await wrapPeerTitle({peerId: chatId.toPeerId(true)})],
                button: {
                  langKey: 'Add'
                }
              });
            }
          }

          const resultChatId = await tab.managers.appChatsManager.editAdmin(
            chatId,
            participant,
            rights,
            rankInputField && cleanMemberTag(rankInputField.value)
          );
          const targetChatId = resultChatId || chatId;

          await applyGuardBotChange?.();

          if(addingBot?.sendStartAfterAdmin && addingBot.startParam) {
            await tab.managers.appMessagesManager.startBot(userId, targetChatId, addingBot.startParam);
          }

          if(addingBot) {
            hotReloadGuard.appImManager.setInnerPeer({peerId: targetChatId.toPeerId(true)});
          }
        };
      } else {
        options.onSomethingChanged = () => solidState.set({rights: p.takeOut()});
        const p = chatPermissions = new ChatPermissions(options as any, tab.managers);
        const initialRights = p.takeOut();
        solidState.setInitial({rights: initialRights});

        options.onSomethingChanged();

        saveCallback = async() => {
          const rights = p.takeOut();
          let targetChatId = chatId;
          if(!deepEqual(rights, initialRights)) {
            // * the server takes less than half a minute ahead as forever: the picked time may have come by the save
            if(rights.until_date) rights.until_date = Math.max(rights.until_date, getServerTime() + 60);
            await tab.managers.appChatsManager.editBanned(
              chatId,
              participant,
              rights
            );

            // The rank must be written to the supergroup id after a restriction migrates the basic group.
            targetChatId = await tab.managers.appChatsManager.migrateChat(chatId);
          }

          const rank = rankInputField && cleanMemberTag(rankInputField.value);
          if(rankInputField && rank !== initialRank) {
            await tab.managers.appChatsManager.editParticipantRank(targetChatId, userId.toPeerId(false), rank);
          }
        };
      }

      if(addingBot && !isBroadcast && !addingBot.existingAdmin) {
        const addAsAdminField = new CheckboxField({
          name: 'add-as-admin',
          toggle: true,
          checked: true,
          listenerSetter: tab.listenerSetter
        });
        const addAsAdminSection = wrapSolidComponent(() => (
          <Section>
            <Row>
              <Row.CheckboxFieldToggle>{addAsAdminField.label}</Row.CheckboxFieldToggle>
              <Row.Title>{i18n('EditAdmin')}</Row.Title>
            </Row>
          </Section>
        ), tab.middlewareHelper.get());

        const onAddAsAdminChange = () => {
          addAsAdmin = addAsAdminField.checked;
          section.classList.toggle('hide', !addAsAdmin);
          guardBotSection?.classList.toggle('hide', !addAsAdmin);
          solidState.set({addAsAdmin});
        };

        tab.listenerSetter.add(addAsAdminField.input)('change', onAddAsAdminChange);
        tab.scrollable.append(addAsAdminSection);
        onAddAsAdminChange();
      }

      tab.scrollable.append(section);
    }

    if(
      editingAdmin &&
      isChannel &&
      user.pFlags.bot_guard &&
      _canEditAdmin &&
      userId !== rootScope.myId
    ) {
      const getCurrentGuardBotId = async() => {
        const channelFull = await tab.managers.appProfileManager.getChannelFull(chatId);
        return channelFull?.guard_bot_id;
      };

      const isThisBot = (guardBotId: Awaited<ReturnType<typeof getCurrentGuardBotId>>) => {
        return !!guardBotId && String(guardBotId) === String(userId);
      };

      const wasEnabled = isThisBot(await getCurrentGuardBotId());

      const checkboxField = new CheckboxField({
        toggle: true,
        checked: wasEnabled,
        listenerSetter: tab.listenerSetter
      });

      const section = guardBotSection = wrapSolidComponent(() => (
        <Section caption="GuardBotProcessJoinRequestsInfo">
          <Row>
            <Row.CheckboxFieldToggle>{checkboxField.label}</Row.CheckboxFieldToggle>
            <Row.Title>{i18n('GuardBotProcessJoinRequests')}</Row.Title>
          </Row>
        </Section>
      ), tab.middlewareHelper.get());

      solidState.setInitial({processJoinRequests: wasEnabled});
      tab.listenerSetter.add(checkboxField.input)('change', () => {
        solidState.set({processJoinRequests: checkboxField.checked});
      });

      section.classList.toggle('hide', !addAsAdmin);
      tab.scrollable.append(section);

      confirmGuardBotChange = async() => {
        const currentGuardBotId = await getCurrentGuardBotId();
        if(!addAsAdmin || !checkboxField.checked || isThisBot(currentGuardBotId)) {
          return;
        }

        const peerId = userId.toPeerId(false);
        // `rejectWithReason` keeps a cancel from rejecting with `undefined`, which the
        // `handleChannelsTooMuch` wrapper around the save would then read `.type` off
        if(currentGuardBotId) {
          await confirmationPopup({
            titleLangKey: 'GuardBotReplaceTitle',
            descriptionLangKey: 'GuardBotReplaceText',
            descriptionLangArgs: [
              await wrapPeerTitle({peerId: currentGuardBotId.toPeerId(false)}),
              await wrapPeerTitle({peerId})
            ],
            button: {
              langKey: 'GuardBotReplaceUse',
              langArgs: [await wrapPeerTitle({peerId})]
            },
            peerId,
            rejectWithReason: true
          });

          return;
        }

        await confirmationPopup({
          titleLangKey: isBroadcast ? 'ChannelSettingsJoinRequestChannel' : 'ChannelSettingsJoinRequest',
          descriptionLangKey: isBroadcast ? 'GuardBotEnableSubscribersText' : 'GuardBotEnableMembersText',
          descriptionLangArgs: [await wrapPeerTitle({peerId})],
          button: {
            langKey: 'GuardBotEnable'
          },
          peerId,
          rejectWithReason: true
        });
      };

      applyGuardBotChange = async() => {
        const currentGuardBotId = await getCurrentGuardBotId();
        const isCurrent = isThisBot(currentGuardBotId);
        if(!addAsAdmin || checkboxField.checked === isCurrent) {
          return;
        }

        try {
          if(checkboxField.checked) {
            await tab.managers.appChatsManager.toggleJoinRequest(chatId, true, {guardBotId: userId});
          } else {
            await tab.managers.appChatsManager.toggleJoinRequest(
              chatId,
              !!(chat as Chat.channel).pFlags.join_request,
              {clearGuardBot: true}
            );
          }
        } catch(err) {
          // the admin rights are already saved by now, so a rejected guard change would otherwise
          // pass silently — the server refuses a bot it does not consider a guard bot at all
          toastNew({langPackKey: 'Error.AnError'});
          throw err;
        }
      };
    }

    let rankInputField: InputField, initialRank: string;
    const peerId = userId.toPeerId(false);
    if(
      isGroup &&
      canHaveMemberTags(chat) &&
      (editingAdmin || canEditMemberTag(chat, peerId, rootScope.myId, participant))
    ) {
      const role: MemberTagRole = editingAdmin ? (isCreator ? 'owner' : 'admin') : 'member';
      initialRank = (participant as ChannelParticipant.channelParticipant).rank || '';
      const inputField = rankInputField = createMemberTagInputField({
        role,
        value: initialRank,
        canBeEdited: editingAdmin ? _canEditAdmin : true
      });

      if(initialRank) {
        solidState.setInitial({rank: initialRank});
      }

      tab.listenerSetter.add(inputField.input)('input', () => {
        solidState.set({rank: cleanMemberTag(inputField.value) || undefined});
        solidState.setValid(inputField.isValid());
      });

      const isSelf = peerId === rootScope.myId;
      const captionArgs = isSelf ? undefined : [await wrapPeerTitle({peerId, onlyFirstName: true})];
      tab.scrollable.append(wrapSolidComponent(() => (
        <Section
          name="EditAdminRank"
          caption={isSelf ? 'MemberTag.AboutSelf' : 'MemberTag.About'}
          captionArgs={captionArgs}
        >
          <MemberTagEditor
            chatPeerId={chatId.toPeerId(true)}
            peerId={peerId}
            role={role}
            inputField={inputField}
          />
        </Section>
      ), tab.middlewareHelper.get()));
    }

    const saveSomethingDifferent = async(btn: HTMLElement, _callback: () => Promise<any>) => {
      if(solidState.saving()) {
        return;
      }

      const toggle = toggleDisability([btn], true);
      const callback = saveCallback;
      try {
        saveCallback = _callback;
        await solidState.save();
      } catch(err) {
        saveCallback = callback;
        toggle();
        throw err;
      }
    };

    if(editingAdmin) {
      if(
        chat.pFlags.creator &&
        user &&
        !user.pFlags.bot &&
        !user.pFlags.deleted &&
        peerId !== rootScope.myId
      ) {
        const btnTransfer = Button('btn-primary btn-transparent primary', {
          icon: 'crown',
          text: getTransferTitleLangKey(isBroadcast)
        });

        const transferOwnership = async() => {
          if(!await showTransferOwnershipPopup({chatId, userId, managers: tab.managers})) {
            throw new Error('ownership not transferred');
          }
        };

        attachClickEvent(btnTransfer, () => {
          saveSomethingDifferent(btnTransfer, transferOwnership).catch(noop);
        }, {listenerSetter: tab.listenerSetter});

        // * offered for an admin with every right only (tdesktop); being anonymous is no right over the chat
        const hasAllRights = () => {
          const {pFlags} = solidState.store.rights as ChatAdminRights;
          return administratorRights.fields.every(({flags: [flag], nested}) => {
            return !!nested || flag === 'anonymous' || !!pFlags[flag as keyof typeof pFlags];
          });
        };

        tab.scrollable.append(wrapSolidComponent(() => (
          <Section class={hasAllRights() ? undefined : 'hide'}>
            {btnTransfer}
          </Section>
        ), tab.middlewareHelper.get()));
      }

      let btnDelete: HTMLElement | undefined;

      if(
        !isCreator &&
        _canEditAdmin &&
        isAdmin &&
        getParticipantPeerId(participant) !== rootScope.myId
      ) {
        const btn = btnDelete = Button('btn-primary btn-transparent danger', {icon: 'deleteuser', text: 'Channel.Admin.Dismiss'});

        const removeAdmin = () => tab.managers.appChatsManager.editAdmin(
          chatId,
          participant,
          {_: 'chatAdminRights', pFlags: {}},
          ''
        );

        attachClickEvent(btn, () => {
          saveSomethingDifferent(btn, removeAdmin);
        }, {listenerSetter: tab.listenerSetter});
      }

      if(btnDelete) {
        tab.scrollable.append(wrapSolidComponent(() => (
          <Section>
            {btnDelete}
          </Section>
        ), tab.middlewareHelper.get()));
      }
    } else {
      const wrapDuration = (duration: number) => {
        return wrapFormattedDuration(formatDuration(duration, 1));
      };

      const getDurationOnClick = (duration: number, isTimestamp: boolean) => {
        const timestamp = isTimestamp ? duration : getServerTime() + duration;
        return () => chatPermissions.setUntilDate(timestamp);
      };

      const durationButtons: ButtonMenuItemOptions[] = [{
        text: 'UserPermissions.Duration.Forever',
        onClick: getDurationOnClick(BANNED_RIGHTS_UNTIL_FOREVER, true)
      }, ...[86400, 86400 * 7, 86400 * 365 / 12].map((duration) => ({
        regularText: wrapDuration(duration),
        onClick: getDurationOnClick(duration, false)
      })), {
        text: 'UserPermissions.Duration.Custom',
        onClick: () => {
          // * a day ahead at first, as tdesktop
          const now = getServerTimeMs();
          showDatePickerPopup({
            initDate: new Date(now + ONE_DAY * 1000),
            minDate: new Date(now),
            minTimeDate: new Date(now),
            minSendDateLangKey: 'NewPoll.MinEndTime',
            now: () => getServerTimeMs() + MILLIS_IN_MINUTE,
            withTime: true,
            onPick: (timestamp) => {
              getDurationOnClick(timestamp, true)();
            },
            btnConfirmLangKey: 'Set'
          });
        }
      }];

      const sectionDuration = wrapSolidComponent(() => {
        const getSubtitle = () => {
          const timestamp = (solidState.store.rights as ChatBannedRights).until_date;
          return timestamp === BANNED_RIGHTS_UNTIL_FOREVER ?
            i18n('UserPermissions.Duration.Forever') :
            formatDate(new Date(timestamp * 1000), {withTime: true});
        };

        return (
          <Section>
            <Row contextMenu={{buttons: durationButtons}}>
              <Row.Title>{i18n('UserPermissions.Duration')}</Row.Title>
              <Row.Subtitle>{getSubtitle()}</Row.Subtitle>
            </Row>
          </Section>
        );
      }, tab.middlewareHelper.get());

      const restrictedByPeerId = (participant as ChannelParticipant.channelParticipantBanned)?.kicked_by?.toPeerId(false);
      const anchor = restrictedByPeerId ? anchorCallback(() => {
        hotReloadGuard.appImManager.setInnerPeer({peerId: restrictedByPeerId});
      }) : undefined;
      if(restrictedByPeerId && anchor) anchor.append(await wrapPeerTitle({peerId: restrictedByPeerId}));
      let btnDeleteException: HTMLElement;
      if(participant._ === 'channelParticipantBanned') {
        btnDeleteException = Button('btn-primary btn-transparent danger', {icon: 'delete', text: 'GroupPermission.Delete'});

        const clearChannelParticipantBannedRights = () => {
          return tab.managers.appChatsManager.clearChannelParticipantBannedRights(
            chatId,
            participant as ChannelParticipant.channelParticipantBanned
          );
        };

        attachClickEvent(btnDeleteException, () => {
          saveSomethingDifferent(btnDeleteException, clearChannelParticipantBannedRights);
        }, {listenerSetter: tab.listenerSetter});
      }

      const btnDelete = Button('btn-primary btn-transparent danger', {icon: 'deleteuser', text: 'UserRestrictionsBlock'});

      const kickFromChat = async() => {
        const peerId = userId.toPeerId();
        await confirmationPopup({
          peerId: chatId.toPeerId(true),
          descriptionLangKey: 'Permissions.RemoveFromGroup',
          descriptionLangArgs: [await wrapPeerTitle({peerId: peerId})],
          titleLangKey: 'ChannelBlockUser',
          button: {
            langKey: 'Remove',
            isDanger: true
          }
        });

        await tab.managers.appChatsManager.kickFromChat(chatId, participant);
      };

      attachClickEvent(btnDelete, async() => {
        saveSomethingDifferent(btnDelete, kickFromChat);
      }, {listenerSetter: tab.listenerSetter});

      const section = wrapSolidComponent(() => (
        <Section
          caption={anchor ? 'UserPermissions.RestrictedBy' : undefined}
          captionArgs={anchor ? [
            anchor,
            formatFullSentTime((participant as ChannelParticipant.channelParticipantBanned).date)
          ] : undefined}
        >
          {btnDeleteException}
          {btnDelete}
        </Section>
      ), tab.middlewareHelper.get());

      tab.scrollable.append(sectionDuration, section);
    }
  })());

  return null;
};

export default ChatUserPermissions;
