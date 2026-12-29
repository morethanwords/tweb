import {Component, createSignal} from 'solid-js';
import Modes from '@config/modes';
import noop from '@helpers/noop';
import {copyTextToClipboard} from '@helpers/clipboard';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import {Chat, ChatFull, ExportedChatInvite} from '@layer';
import Button from '@components/button';
import {setButtonLoader} from '@components/putPreloader';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import RadioFormTsx, {type RadioFormTsxValue} from '@components/radioFormTsx';
import Row from '@components/rowTsx';
import {toastNew} from '@components/toast';
import {UsernameInputField} from '@components/usernameInputField';
import {i18n} from '@lib/langPack';
import showPeerPopup from '@components/popups/peer';
import ButtonCorner from '@components/buttonCorner';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {refocusIfLost} from '@helpers/dom/focusTrap';
import simulateEvent from '@helpers/dom/dispatchEvent';
import toggleDisability from '@helpers/dom/toggleDisability';
import rootScope from '@lib/rootScope';
import Section from '@components/section';
import UsernamesSection from '@components/usernamesSection';
import getPeerEditableUsername from '@appManagers/utils/peers/getPeerEditableUsername';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {purchaseUsernameCaption} from '@components/sidebarLeft/tabs/purchaseUsernameCaption';
import confirmationPopup from '@components/confirmationPopup';
import {handleChannelsTooMuch, showPublicLinksTooMuchPopup} from '@components/popups/channelsTooMuch';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {type AppChatTypeTab} from '@components/solidJsTabs/tabs';
import anchorCallback from '@helpers/dom/anchorCallback';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import toastError from '@components/toastError';

const ChatType: Component = () => {
  const [tab] = useSuperTab<typeof AppChatTypeTab>();
  const promiseCollector = usePromiseCollector();
  const {apiManagerProxy} = useHotReloadGuard();
  const middleware = tab.middlewareHelper.get();
  const {chatId, chatFull} = tab.payload;

  promiseCollector.collect((async() => {
    tab.container.classList.add('edit-peer-container', 'group-type-container');

    const isBroadcast = await tab.managers.appChatsManager.isBroadcast(chatId);
    const linkedChatId = (chatFull as ChatFull.channelFull).linked_chat_id;
    const privacySignal = createSignal<'private' | 'public'>();
    const joinToSendSignal = createSignal(false);
    const joinRequestSignal = createSignal(false);
    const noForwardsSignal = createSignal(false);
    const noForwardsBusySignal = createSignal(false);
    const privacyValues: RadioFormTsxValue<'private' | 'public'>[] = [{
      langPackKey: isBroadcast ? 'ChannelPrivate' : 'MegaPrivate',
      subtitle: i18n(isBroadcast ? 'ChannelPrivateInfo' : 'MegaPrivateInfo'),
      value: 'private'
    }, {
      langPackKey: isBroadcast ? 'ChannelPublic' : 'MegaPublic',
      subtitle: i18n(isBroadcast ? 'ChannelPublicInfo' : 'MegaPublicInfo'),
      value: 'public'
    }];

    tab.title.replaceChildren(i18n(isBroadcast ? 'ChannelType' : 'GroupType'));

    const publicContainer = document.createElement('div');
    let joinRequestSection: HTMLElement | undefined;
    // * anyone joins a public channel. Not for a private basic group: approval alone would turn it into a supergroup for good
    const canHaveJoinRequests = () => isBroadcast ?
      privacySignal[0]() === 'private' :
      !!linkedChatId || privacySignal[0]() === 'public' || chat._ === 'channel';
    let onChange = () => {};
    const onPrivacyChange = (value: 'private' | 'public') => {
      privacySignal[1](value);
      const a: HTMLElement[][] = [[privateSection], [publicContainer]];
      if(value === 'public') a.reverse();

      a[0].forEach((container) => container.classList.remove('hide'));
      a[1].forEach((container) => container.classList.add('hide'));

      joinRequestSection?.classList.toggle('hide', !canHaveJoinRequests());

      // * last: it may take the choice back to private
      onChange();
    };

    const section = wrapSolidComponent(() => (
      <Section name={isBroadcast ? 'ChannelType' : 'GroupType'}>
        <RadioFormTsx
          selected={privacySignal[0]()}
          values={privacyValues}
          onChange={onPrivacyChange}
        />
      </Section>
    ), tab.middlewareHelper.get());

    let chat: Chat = apiManagerProxy.getChat(chatId);

    const chatUpdateListeners: {[type in 'basic']: (() => void)[]} = {basic: []};
    const addChatUpdateListener = (callback: () => void, type: 'basic' = 'basic') => {
      chatUpdateListeners[type].push(callback);
    };

    tab.listenerSetter.add(rootScope)('chat_update', (updatedChatId) => {
      if(chatId === updatedChatId) {
        chat = apiManagerProxy.getChat(chatId) as typeof chat;
        chatUpdateListeners['basic'].forEach((callback) => callback());
      }
    });

    const inviteLinkSignal = createSignal((chatFull.exported_invite as ExportedChatInvite.chatInviteExported | undefined)?.link ?? '');
    if(!inviteLinkSignal[0]()) {
      // * a chat may have none yet: it is made while the screen is already of use
      tab.managers.appProfileManager.getChatInviteLink(chatId).then((link) => {
        inviteLinkSignal[1](link);
      }, (err: ApiError) => {
        toastError(err, 'chat invite link error', tab.managers);
      });
    }

    const btnRevoke = Button('btn-primary btn-transparent danger', {icon: 'delete', text: 'RevokeLink'});

    attachClickEvent(btnRevoke, () => {
      showPeerPopup('revoke-link', {
        buttons: [{
          langKey: 'RevokeButton',
          callback: () => {
            const toggle = toggleDisability([btnRevoke], true);

            tab.managers.appProfileManager.getChatInviteLink(chatId, true).then((link) => {
              inviteLinkSignal[1](link);
            }, (err: ApiError) => {
              toastError(err, 'revoke link error');
            }).finally(toggle);
          }
        }],
        titleLangKey: 'RevokeLink',
        descriptionLangKey: 'RevokeAlert'
      });
    }, {listenerSetter: tab.listenerSetter});

    const privateSection = wrapSolidComponent(() => (
      <Section>
        <Row
          clickable={() => {
            const link = inviteLinkSignal[0]();
            if(!link) return;
            copyTextToClipboard(link);
            toastNew({langPackKey: 'LinkCopied'});
          }}
        >
          <Row.Title>{inviteLinkSignal[0]()}</Row.Title>
          <Row.Subtitle>{i18n(isBroadcast ? 'ChannelPrivateLinkHelp' : 'MegaPrivateLinkHelp')}</Row.Subtitle>
        </Row>
        {btnRevoke}
      </Section>
    ), tab.middlewareHelper.get());

    const inputWrapper = document.createElement('div');
    inputWrapper.classList.add('input-wrapper');

    const placeholder = 't.me/';

    // * asked anew each time: a collectible username is shown or hidden at once, while the screen is open
    const isPublicNow = () => !!(getPeerEditableUsername(chat as Chat.channel) || getPeerActiveUsernames(chat as Chat.channel).length);
    const hasOtherActiveUsername = () => {
      const ownUsername = getPeerEditableUsername(chat as Chat.channel);
      return !!ownUsername && getPeerActiveUsernames(chat as Chat.channel).some((username) => username !== ownUsername);
    };

    // * the chat's own link can be dropped when a collectible one keeps the chat public, as in tdesktop
    const canSaveLink = () => linkInputField.isValidToChange() && (
      linkInputField.input.classList.contains('valid') ||
      (linkInputField.value === placeholder && hasOtherActiveUsername())
    );

    let changedPrivacy: boolean, changedJoinToSend: boolean, changedJoinRequest: boolean;
    onChange = () => {
      changedPrivacy = privacySignal[0]() === 'private' ? isPublicNow() : canSaveLink();
      changedJoinToSend = !isBroadcast && joinToSendSignal[0]() !== originalJoinToSend;
      // * where the switch is hidden, what it has is neither changed nor lost by saving
      changedJoinRequest = joinRequestSignal[0]() !== originalJoinRequest && canHaveJoinRequests();
      applyBtn.classList.toggle('is-visible', changedPrivacy || changedJoinToSend || changedJoinRequest);

      const {error} = linkInputField;
      const isPurchase = error?.type === 'USERNAME_PURCHASE_AVAILABLE';
      setUsername(isPurchase ? linkInputField.getValue() : '');

      if(error?.type === 'CHANNELS_ADMIN_PUBLIC_TOO_MUCH' && privacySignal[0]() === 'public' && originalPrivacy === 'private' && middleware()) {
        linkInputField.error = undefined;
        onPrivacyChange('private');
        // * the link field had the focus and is hidden now: the popup gives it back to what is focused as it opens
        if(Modes.a11y) section.querySelector<HTMLInputElement>('input:checked')?.focus({preventScroll: true});
        showPublicLinksTooMuchPopup().then(() => {
          if(!middleware()) return;
          onPrivacyChange('public');
          // * the name typed is checked again
          simulateEvent(linkInputField.input, 'input');
        }, (err: ApiError | undefined) => {
          if(err) toastError(err, 'public links error', tab.managers);
        });
      }
    };

    const linkInputField = new UsernameInputField({
      label: 'SetUrlPlaceholder',
      name: 'group-public-link',
      plainText: true,
      listenerSetter: tab.listenerSetter,
      availableText: 'Link.Available',
      invalidText: 'Link.Invalid',
      takenText: 'Link.Taken',
      onChange: onChange,
      peerId: chatId.toPeerId(true),
      head: placeholder
    }, tab.managers);

    const {setUsername, element: p} = purchaseUsernameCaption();

    const originalValue = placeholder + (getPeerEditableUsername(chat as Chat.channel) || '');
    const originalPrivacy = isPublicNow() ? 'public' : 'private';
    privacySignal[1](originalPrivacy);

    inputWrapper.append(linkInputField.container);

    const publicSection = wrapSolidComponent(() => (
      <Section
        noDelimiter
        caption={<>
          {p}
          {i18n(isBroadcast ? 'Channel.UsernameAboutChannel' : 'Channel.UsernameAboutGroup')}
        </>}
      >
        {inputWrapper}
      </Section>
    ), tab.middlewareHelper.get());

    const usernamesSection = wrapSolidComponent(
      () => (
        <UsernamesSection
          peerId={chatId.toPeerId(true)}
          peer={chat as Chat.channel}
          usernameInputField={linkInputField}
        />
      ),
      tab.middlewareHelper.get()
    );
    publicContainer.append(publicSection, usernamesSection);

    const applyBtn = ButtonCorner({icon: 'check', className: 'is-visible', ariaLabel: 'Save'});
    tab.content.append(applyBtn);

    // * none for a private chat; an empty one drops the chat's own link only, the collectible ones stay
    const getUsername = () => privacySignal[0]() === 'public' ? linkInputField.getValue() : undefined;

    const changePrivacy = async(username: string | undefined) => {
      const channelId = await tab.managers.appChatsManager.migrateChat(chatId);
      if(username === undefined) {
        return tab.managers.appChatsManager.makeChannelPrivate(channelId);
      } else {
        return tab.managers.appChatsManager.updateUsername(channelId, username);
      }
    };

    const confirmChangingPrivacy = async(username: string | undefined) => {
      if(username === undefined) {
        const chat = apiManagerProxy.getChat(chatId);
        const wasUsername = getPeerEditableUsername(chat as Chat.channel) || getPeerActiveUsernames(chat as Chat.channel)[0];
        if(wasUsername) {
          await confirmationPopup({
            descriptionLangKey: isBroadcast ? 'ChannelVisibility.Confirm.MakePrivate.Channel' : 'ChannelVisibility.Confirm.MakePrivate.Group',
            descriptionLangArgs: [wasUsername],
            button: {
              langKey: 'OK'
            }
          });
        }
      }
    };

    // * the links already given out keep their own setting unless told otherwise, as in tdesktop
    const askApplyToInvites = async(enabled: boolean) => {
      if(chat._ !== 'channel') return false;
      // * who may not see the links is not asked about them
      const invites = await tab.managers.appChatInvitesManager.getAdminsWithInvites(chatId).catch(noop);
      const count = invites ? invites.admins.reduce((sum, admin) => sum + admin.invites_count, 0) : 0;
      if(!count) return false;
      // * the screen was closed meanwhile: the same as the question closed
      if(!middleware()) return Promise.reject();

      return confirmationPopup({
        titleLangKey: 'JoinRequest.ApplyToInvites.Title',
        descriptionLangKey: enabled ?
          (isBroadcast ? 'JoinRequest.ApplyToInvites.EnableChannel' : 'JoinRequest.ApplyToInvites.EnableGroup') :
          (isBroadcast ? 'JoinRequest.ApplyToInvites.DisableChannel' : 'JoinRequest.ApplyToInvites.DisableGroup'),
        descriptionLangArgs: [count],
        button: {langKey: 'Apply'},
        cancelButton: {langKey: 'JoinRequest.ApplyToInvites.Skip'},
        rejectWithReason: true
      }).then(() => true, (reason) => reason === 'canceled' ? false : Promise.reject());
    };

    attachClickEvent(applyBtn, async() => {
      // * public with no link to save: nothing is saved by halves, as in tdesktop
      if(
        privacySignal[0]() === 'public' &&
        !canSaveLink() &&
        (!getPeerActiveUsernames(chat as Chat.channel).length || linkInputField.isChanged())
      ) {
        if(!linkInputField.getValue()) linkInputField.setError('Link.Invalid');
        linkInputField.input.focus();
        return;
      }

      // * as they are at the press: the form can still be changed while the questions and the requests go on
      const username = getUsername();
      const joinToSendValue = joinToSendSignal[0](), joinRequestValue = joinRequestSignal[0]();
      const isPrivacyChanged = changedPrivacy, isJoinToSendChanged = changedJoinToSend, isJoinRequestChanged = changedJoinRequest;

      if(isPrivacyChanged) {
        await confirmChangingPrivacy(username);
      }

      const unsetLoader = setButtonLoader(applyBtn);
      try {
        const applyToInvites = isJoinRequestChanged && await askApplyToInvites(joinRequestValue);

        if(isPrivacyChanged) {
          await handleChannelsTooMuch(() => changePrivacy(username));
        }

        if(isJoinToSendChanged || isJoinRequestChanged) {
          const callbacks = [
            isJoinToSendChanged && (() => tab.managers.appChatsManager.toggleJoinToSend(
              chatId,
              joinToSendValue
            )),
            isJoinRequestChanged && (() => tab.managers.appChatsManager.toggleJoinRequest(
              chatId,
              joinRequestValue,
              {applyToInvites}
            ))
          ].filter((callback): callback is () => Promise<void> => !!callback);

          for(const callback of callbacks) {
            await handleChannelsTooMuch(callback);
          }
        }

        tab.close();
      } catch(err) {
        unsetLoader();
        // * the busy button could not keep the focus, nor the question about the links give it back
        if(Modes.a11y) refocusIfLost(applyBtn);
        if(err) { // * nothing is thrown when a popup is closed: a limit's, the question about the links
          toastError(err as ApiError, 'changePrivacy error', tab.managers);
        }
      }
    }, {listenerSetter: tab.listenerSetter, cancelMouseDown: true});

    tab.scrollable.append(section, privateSection, publicContainer);

    // * as the switches start, so that the first fill counts them untouched
    let originalJoinToSend = false, originalJoinRequest = false;
    {
      const canToggleJoinRequest = () => {
        return linkedChatId && !isBroadcast ? joinToSendSignal[0]() : canHaveJoinRequests();
      };

      const toggleJoinRequestVisibility = () => {
        if(linkedChatId && !canToggleJoinRequest() && joinRequestSignal[0]()) {
          joinRequestSignal[1](false);
        }
      };

      const onChatUpdate = () => {
        const isJoinToSendTouched = joinToSendSignal[0]() !== originalJoinToSend;
        const isJoinRequestTouched = joinRequestSignal[0]() !== originalJoinRequest;
        originalJoinToSend = !!(chat as Chat.channel).pFlags.join_to_send;
        originalJoinRequest = !!(chat as Chat.channel).pFlags.join_request;
        // * an unsaved choice stays: saving a new username brings this update before the switches are sent
        if(!isJoinToSendTouched) joinToSendSignal[1](originalJoinToSend);
        if(!isJoinRequestTouched) joinRequestSignal[1](originalJoinRequest);
        onChange();
      };

      let sectionCaption!: HTMLElement;
      const section = joinRequestSection = wrapSolidComponent(() => (
        <Section
          name={isBroadcast ? undefined : 'ChannelSettingsJoinTitle'}
          caption={true}
          captionRef={(element) => sectionCaption = element}
        >
          <>
            {!isBroadcast && (
              <Row classList={{hide: !linkedChatId}}>
                <Row.CheckboxFieldToggle>
                  <CheckboxFieldTsx
                    signal={joinToSendSignal}
                    toggle
                    onChange={() => {
                      toggleJoinRequestVisibility();
                      onChange();
                    }}
                  />
                </Row.CheckboxFieldToggle>
                <Row.Title>{i18n('ChannelSettingsJoinToSend')}</Row.Title>
              </Row>
            )}
            <Row classList={{hide: !canToggleJoinRequest()}}>
              <Row.CheckboxFieldToggle>
                <CheckboxFieldTsx
                  signal={joinRequestSignal}
                  toggle
                  onChange={onChange}
                />
              </Row.CheckboxFieldToggle>
              <Row.Title>{i18n(
                isBroadcast ? 'ChannelSettingsJoinRequestChannel' : 'ChannelSettingsJoinRequest'
              )}</Row.Title>
            </Row>
          </>
        </Section>
      ), tab.middlewareHelper.get());

      addChatUpdateListener(onChatUpdate);
      onChatUpdate();

      const updateCaption = async() => {
        const guardBotId = (await tab.managers.appProfileManager.getCachedFullChat(chatId) as ChatFull.channelFull)?.guard_bot_id;
        const nodes: (Node | string)[] = [
          i18n(linkedChatId && !isBroadcast ? 'ChannelSettingsJoinToSendInfo' : 'ChannelSettingsJoinRequestInfo')
        ];

        const guardBotUsername = guardBotId &&
          getPeerActiveUsernames(await tab.managers.appUsersManager.getUser(guardBotId.toUserId()))[0];
        if(guardBotUsername) {
          const peerId = guardBotId.toPeerId(false);
          const anchor = anchorCallback(async() => {
            const participant = await tab.managers.appProfileManager.getParticipant(chatId, peerId);
            if(participant) {
              hotReloadGuard.tabs.openUserPermissionsTab(tab.slider, chatId, participant, true);
            }
          });
          anchor.dir = 'ltr';
          anchor.append('@' + guardBotUsername);
          nodes.push(' ', i18n('GuardBotManagedBy', [anchor]));
        }

        sectionCaption.replaceChildren(...nodes);
      };

      await updateCaption();
      tab.listenerSetter.add(rootScope)('chat_full_update', (updatedChatId) => {
        if(chatId === updatedChatId) {
          updateCaption();
        }
      });

      tab.scrollable.append(section);
    }

    {
      const section = wrapSolidComponent(() => (
        <Section
          name="SavingContentTitle"
          caption={isBroadcast ? 'RestrictSavingContentInfoChannel' : 'RestrictSavingContentInfoGroup'}
        >
          <Row disabled={noForwardsBusySignal[0]()}>
            <Row.CheckboxFieldToggle>
              <CheckboxFieldTsx
                signal={noForwardsSignal}
                toggle
                disabled={noForwardsBusySignal[0]()}
                onChange={(checked) => {
                  noForwardsBusySignal[1](true);
                  tab.managers.appProfileManager.toggleNoForwards(chatId.toPeerId(true), checked).catch((err: ApiError) => {
                    onChatUpdate();
                    toastError(err, 'toggle no forwards error', tab.managers);
                  }).finally(() => {
                    noForwardsBusySignal[1](false);
                  });
                }}
              />
            </Row.CheckboxFieldToggle>
            <Row.Title>{i18n('RestrictSavingContent')}</Row.Title>
          </Row>
        </Section>
      ), tab.middlewareHelper.get());

      const onChatUpdate = () => {
        noForwardsSignal[1](!!(chat as Chat.channel).pFlags.noforwards);
      };

      addChatUpdateListener(onChatUpdate);
      onChatUpdate();

      tab.scrollable.append(section);
    }

    onPrivacyChange(originalPrivacy);
    linkInputField.setOriginalValue(originalValue, true);
  })());

  return null;
};

export default ChatType;
