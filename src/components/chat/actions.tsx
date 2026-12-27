import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import toastError from '@components/toastError';
import type ChatTopbar from '@components/chat/topbar';
import Chat from '@components/chat/chat';
import {ChatType} from '@components/chat/chatType';
import {LangPackKey, i18n} from '@lib/langPack';
import {DocumentAttribute, EmojiStatus, PeerSettings} from '@layer';
import {AppManagers} from '@lib/managers';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import callbackify from '@helpers/callbackify';
import confirmationPopup from '@components/confirmationPopup';
import classNames from '@helpers/string/classNames';
import ListenerSetter from '@helpers/listenerSetter';
import Icon from '@components/icon';
import PeerTitle from '@components/peerTitle';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import showPeerPopup from '@components/popups/peer';
import {toast, toastNew} from '@components/toast';
import formatUserPhone from '@components/wrappers/formatUserPhone';
import {formatFullSentTime} from '@helpers/date';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapEmojiStatus from '@components/wrappers/emojiStatus';
import createMiddleware from '@helpers/solid/createMiddleware';
import Modes from '@config/modes';
import anchorCallback from '@helpers/dom/anchorCallback';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import wrapLeftToRight from '@helpers/dom/wrapLeftToRight';
import {AckedResult} from '@lib/superMessagePort';
import {Accessor, createSignal, For, Show} from 'solid-js';
import TopbarPlate, {createTopbarPlate, TopbarPlateController} from '@components/chat/topbarPlate';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {hotListen} from '@helpers/hotModule';

type PeerSettingsKey = Extract<
  keyof PeerSettings['pFlags'],
  'add_contact' | 'autoarchived' | 'block_contact' | 'report_spam' | 'share_contact' | 'spam'
>;

type ActionKey = PeerSettingsKey | 'reopen_topic' | 'set_bot_photo' | 'block_bot' | 'report_bot_inviter';

type ActionDef = {
  key: ActionKey,
  onClick: () => void,
  danger?: boolean,
  icon?: Icon,
  keepCase?: boolean
};

type PeerSettingsActionDef = ActionDef & {key: PeerSettingsKey};

type NoteworthyEmojiStatus = EmojiStatus.emojiStatus | EmojiStatus.emojiStatusCollectible;

// a bot whose owner invited the user to it: the inviter is who a spam report is about, the bot is blocked apart
type BotInviteInfo = {
  inviterPeerId: PeerId,
  ownerPeerId?: PeerId
};

type RequestChatInfo = {
  peerId: PeerId,
  title: string,
  date: number,
  isBroadcast: boolean
};

const LANG_KEY_MAP: Record<ActionKey, LangPackKey> = {
  add_contact: 'AddContact',
  autoarchived: 'Unarchive',
  block_contact: 'BlockUser',
  report_spam: 'DeleteReportSpam',
  share_contact: 'ShareMyPhoneNoCaps',
  reopen_topic: 'RestartTopic',
  set_bot_photo: 'SetProfilePhoto',
  // the bar of a chat marked as spam offers to take the mark off
  spam: 'NotSpamNoCaps',
  block_bot: 'BotStop',
  report_bot_inviter: 'DeleteReportSpam'
};

// Desktop records emptiness on the bot chat's first open and keeps prompt dismissal local to the account session.
const botPhotoPromptOpenedEmpty = new Map<PeerId, boolean>();
const botPhotoPromptHidden = new Set<PeerId>();
hotListen(import.meta.hot, rootScope, 'account_switched', () => {
  botPhotoPromptOpenedEmpty.clear();
  botPhotoPromptHidden.clear();
});

export type ChatActionsPlate = TopbarPlateController & {
  set: (peerId: PeerId, settings: PeerSettings) => () => void,
  unset: (peerId: PeerId) => void,
  setPeerId: (peerId: PeerId) => Promise<AckedResult<() => void>>
};

function ActionsPlateBody(props: {
  buttons: Accessor<ActionDef[] | undefined>,
  requestChat: Accessor<RequestChatInfo | undefined>,
  emojiStatus: Accessor<NoteworthyEmojiStatus | undefined>,
  spam: Accessor<boolean>,
  botInvite: Accessor<BotInviteInfo | undefined>,
  canClose: Accessor<boolean>,
  onClose: () => void,
  onRequestChatClick: (info: RequestChatInfo) => void,
  // the plate's height follows its text, which names peers as their titles come
  onTextChanged: () => void
}) {
  return (
    <Show
      keyed
      when={props.requestChat()}
      fallback={
        <>
          <Show when={props.spam()}>
            <div class="pinned-actions-text pinned-actions-spam">{i18n('SpamAutoMarkedHint')}</div>
          </Show>
          <div class="pinned-actions-row">
            <Show when={props.buttons()}>
              {(btns) => (
                <For each={btns()}>
                  {(action) => (
                    <TopbarPlate.PrimaryButton
                      danger={action.danger}
                      onClick={action.onClick}
                    >
                      {action.icon && Icon(action.icon, 'pinned-actions-primary-button-icon')}
                      {(() => {
                        const text = i18n(LANG_KEY_MAP[action.key]);
                        text.classList.add(
                          'pinned-actions-primary-button-text',
                          'text-overflow-no-wrap',
                          ...(action.keepCase ? [] : ['text-uppercase'])
                        );
                        return text;
                      })()}
                    </TopbarPlate.PrimaryButton>
                  )}
                </For>
              )}
            </Show>
            {/* Nothing to dismiss when the plate only carries the topic-reopen action —
                tdesktop's reopen bar has no close button either. */}
            <Show when={props.canClose()}>
              <TopbarPlate.CloseButton onClick={props.onClose} />
            </Show>
          </div>
          <Show keyed when={props.botInvite()}>
            {(info) => {
              const titles: Promise<void>[] = [];
              const boldTitle = (peerId: PeerId) => {
                const b = document.createElement('b');
                const title = new PeerTitle({peerId});
                titles.push(title.ready);
                b.append(title.element);
                return b;
              };
              const inviter = boldTitle(info.inviterPeerId);
              const text = info.ownerPeerId && info.ownerPeerId !== info.inviterPeerId ?
                i18n('BotInvite.InvitedYouOwned', [inviter, boldTitle(info.ownerPeerId)]) :
                i18n('Chat.Service.BotInvitedYou', [inviter]);

              Promise.all(titles).then(props.onTextChanged);
              text.classList.add('pinned-actions-text');
              return text;
            }}
          </Show>
          {/* keyed for the same reason as the join-request line: the note is built
              imperatively, so a swap between two statuses has to rebuild it */}
          <Show keyed when={props.emojiStatus()}>
            {(status) => {
              const middleware = createMiddleware().get();
              const emoji = document.createElement('span');
              wrapEmojiStatus({emojiStatus: status, wrapOptions: {middleware}}).then((wrapped) => {
                if(middleware()) emoji.replaceWith(wrapped);
              });

              const link = anchorCallback(() => void hotReloadGuard.showPremiumPopup({feature: 'emoji_status'}));
              link.append(i18n('BoostingPremium'));
              if(!Modes.a11y) link.tabIndex = -1;

              const text = i18n('ReportSpamUserEmojiStatusHint', [emoji, link]);
              text.classList.add('pinned-actions-text');
              return text;
            }}
          </Show>
        </>
      }
    >
      {(info) => {
        const peerTitle = new PeerTitle();
        peerTitle.update({peerId: info.peerId});

        const chatTitle = document.createElement('span');
        setInnerHTML(chatTitle, wrapEmojiText(info.title));

        return (
          <TopbarPlate.PrimaryButton
            quiet
            class="pinned-actions-info rp-overflow"
            onClick={() => props.onRequestChatClick(info)}
          >
            {i18n(
              info.isBroadcast ? 'ChatWithChannelAdmin' : 'ChatWithGroupAdmin',
              [peerTitle.element, chatTitle]
            )}
          </TopbarPlate.PrimaryButton>
        );
      }}
    </Show>
  );
}

export default function createChatActionsPlate(
  topbar: ChatTopbar,
  chat: Chat,
  managers: AppManagers,
  peerSettingsConsumer?: Pick<ChatActionsPlate, 'set' | 'unset'>
): ChatActionsPlate {
  const [buttons, setButtons] = createSignal<ActionDef[] | undefined>();
  const [requestChat, setRequestChat] = createSignal<RequestChatInfo | undefined>();
  const [emojiStatus, setEmojiStatus] = createSignal<NoteworthyEmojiStatus | undefined>();
  const [spam, setSpam] = createSignal(false);
  const [botInvite, setBotInvite] = createSignal<BotInviteInfo | undefined>();
  const [canClose, setCanClose] = createSignal(false);
  const [disabled, setDisabled] = createSignal(false);

  let currentPeerId: PeerId | undefined;
  let currentThreadId: number | undefined;
  let currentSettings: PeerSettings | undefined;
  let peerSettingsActions: ActionDef[] = [];
  let requestChatInfo: RequestChatInfo | undefined;
  let botInviteInfo: BotInviteInfo | undefined;
  let canReopenTopic = false;
  let canSetBotPhoto = false;

  const freeze = async(promise: Promise<any>) => {
    setDisabled(true);
    try {
      await promise;
    } catch(err) {

    }
    setDisabled(false);
  };

  const blockContactAction: PeerSettingsActionDef = {
    key: 'block_contact',
    onClick: () => {
      topbar.blockUser(
        !!currentSettings?.pFlags.report_spam,
        true,
        (promise) => freeze(promise)
      );
    },
    danger: true
  };

  const actions: PeerSettingsActionDef[] = [{
    key: 'autoarchived',
    onClick: () => {
      if(currentPeerId === undefined) return;
      freeze(managers.appProfileManager.unarchiveFromSettingsBar(currentPeerId));
    }
  }, blockContactAction, {
    key: 'add_contact',
    onClick: () => topbar.addContact()
  }, {
    key: 'share_contact',
    onClick: async() => {
      const peerId = currentPeerId;
      if(peerId === undefined) return;
      const userId = peerId.toUserId();
      const myPhone = apiManagerProxy.getUser(rootScope.myId.toUserId())?.phone;
      await confirmationPopup({
        titleLangKey: 'ShareYouPhoneNumberTitle',
        descriptionLangKey: 'AreYouSureShareMyContactInfoUser',
        descriptionLangArgs: [
          myPhone ? wrapLeftToRight(formatUserPhone(myPhone)) : '',
          await wrapPeerTitle({peerId})
        ],
        button: {langKey: 'OK'}
      });

      const promise = managers.appUsersManager.acceptContact(userId).then(() => {
        toastNew({
          langPackKey: 'Conversation.ShareMyPhoneNumber.StatusSuccess',
          langPackArguments: [new PeerTitle({peerId, onlyFirstName: true}).element]
        });
      });
      freeze(promise);
    }
  }, {
    key: 'report_spam',
    onClick: async() => {
      const peerId = currentPeerId;
      if(peerId === undefined) return;
      if(peerId.isUser()) {
        blockContactAction.onClick();
      } else {
        await confirmationPopup({
          titleLangKey: 'Chat.Confirm.ReportSpam.Header',
          descriptionLangKey: await managers.appPeersManager.isBroadcast(peerId) ?
            'Chat.Confirm.ReportSpam.Channel' :
            'Chat.Confirm.ReportSpam.Group',
          button: {langKey: 'ReportChat'}
        });

        const promise = Promise.all([
          managers.appMessagesManager.reportSpam(peerId),
          managers.appChatsManager.leave(peerId.toChatId())
        ]);
        freeze(promise);
      }
    },
    danger: true
  }];

  const notSpamAction: PeerSettingsActionDef = {
    key: 'spam',
    // * returned: the button stays disabled until the answer, for a key pressed again too
    onClick: () => {
      if(currentPeerId === undefined) return;
      return freeze(managers.appProfileManager.reportNotSpam(currentPeerId).then(() => {
        const title = document.createElement('b');
        title.append(i18n('NotSpamMovedTitle'));
        const content = document.createElement('span');
        content.append(title, ' ', i18n('NotSpamMovedText'));
        toast(content);
      }, (err: ApiError) => toastError(err, 'not spam error', managers)));
    }
  };

  const isSpamBar = () => peerSettingsActions.includes(notSpamAction);
  const botInviteActions: ActionDef[] = [{
    key: 'block_bot',
    onClick: () => topbar.blockUser(false, true, (promise) => freeze(promise)),
    danger: true
  }, {
    key: 'report_bot_inviter',
    onClick: async() => {
      const peerId = currentPeerId;
      if(peerId === undefined || !botInviteInfo) return;
      const inviterTitle = await wrapPeerTitle({peerId: botInviteInfo.inviterPeerId});
      // the confirmation opens over whatever account is shown: one switched away from has nobody to answer it
      if(isSessionLeaving(getManagersSession(managers))) return;
      await confirmationPopup({
        titleLangKey: 'Chat.Confirm.ReportSpam.Header',
        descriptionLangKey: 'BotInvite.ReportInviter',
        descriptionLangArgs: [inviterTitle],
        button: {langKey: 'ReportChat', isDanger: true}
      });

      freeze(managers.appProfileManager.reportBotInviter(peerId).then((done) => {
        toastNew({langPackKey: done ? 'ReportSentInfo' : 'Error.AnError'});
      }, (err: ApiError) => toastError(err, 'report bot inviter error', managers)));
    },
    danger: true
  }];

  const reopenTopicAction: ActionDef = {
    key: 'reopen_topic',
    onClick: () => {
      if(currentPeerId === undefined || currentThreadId === undefined) return;
      freeze(managers.appMessagesManager.editForumTopic({
        peerId: currentPeerId,
        topicId: currentThreadId,
        closed: false
      }));
    }
  };

  const setBotPhotoAction: ActionDef = {
    key: 'set_bot_photo',
    icon: 'cameraadd',
    keepCase: true,
    onClick: () => topbar.editBot()
  };

  const showRequestChatInfoPopup = (info: RequestChatInfo) => {
    showPeerPopup('popup-confirmation', {
      titleLangKey: info.isBroadcast ? 'ChatWithAdminChannelTitle' : 'ChatWithAdminGroupTitle',
      descriptionLangKey: 'ChatWithAdminMessage',
      descriptionLangArgs: [wrapEmojiText(info.title), formatFullSentTime(info.date, true, true)],
      buttons: [{
        // `isCancel` keeps `addCancelButton` from adding a second button
        langKey: 'IUnderstand',
        isCancel: true,
        callback: () => {
          managers.appProfileManager.hidePeerSettingsBar(info.peerId);
        }
      }]
    });
  };

  const onClose = () => {
    if(canSetBotPhoto && !peerSettingsActions.length) {
      if(currentPeerId !== undefined) {
        botPhotoPromptHidden.add(currentPeerId);
      }
      canSetBotPhoto = false;
      applyState();
      return;
    }

    if(currentPeerId !== undefined) {
      managers.appProfileManager.hidePeerSettingsBar(currentPeerId);
    }

    peerSettingsActions = [];
    applyState();
  };

  const plate = createTopbarPlate({
    modifier: 'actions',
    // 'auto' because the request-chat line wraps; the button rows keep their fixed
    // height through `min-height` in the stylesheet.
    height: 'auto',
    class: () => classNames(
      disabled() && 'is-disabled',
      (buttons()?.length ?? 0) > 1 && 'is-multiple',
      buttons()?.length === 1 && !canClose() && 'is-single'
    ),
    onVisibilityChange: () => topbar.setFloating(),
    render: () => (
      <ActionsPlateBody
        buttons={buttons}
        requestChat={requestChat}
        emojiStatus={emojiStatus}
        spam={spam}
        botInvite={botInvite}
        canClose={canClose}
        onClose={onClose}
        onRequestChatClick={showRequestChatInfoPopup}
        onTextChanged={() => topbar.setFloating()}
      />
    )
  });

  const applyState = () => {
    setRequestChat(requestChatInfo);
    setSpam(isSpamBar() && !requestChatInfo);
    setBotInvite(botInviteInfo);
    if(requestChatInfo) {
      setButtons(undefined);
      setCanClose(false);
      plate.setHidden(false);
    } else {
      let list = canReopenTopic ? [reopenTopicAction, ...peerSettingsActions] : peerSettingsActions;
      if(!list.length && canSetBotPhoto) {
        list = [setBotPhotoAction];
      }

      const visible = list.slice(0, 2);
      setButtons(visible.length ? visible : undefined);
      setCanClose(!!peerSettingsActions.length || canSetBotPhoto);
      plate.setHidden(!visible.length);
    }

    topbar.setFloating();
  };

  const supportsTopicReopen = (peerId: PeerId | undefined, threadId: number | undefined) => {
    return !!threadId && !!peerId?.isAnyChat() && chat.type === ChatType.Chat;
  };

  const ackedCanReopenTopic = (peerId: PeerId, threadId: number | undefined): Promise<AckedResult<boolean>> => {
    if(!threadId || !supportsTopicReopen(peerId, threadId)) {
      return Promise.resolve({cached: true, result: Promise.resolve(false)});
    }

    return managers.acknowledged.dialogsStorage.canReopenTopic(peerId, threadId);
  };

  const refreshCanReopenTopic = async() => {
    const peerId = currentPeerId, threadId = currentThreadId;
    if(!peerId || !threadId || !supportsTopicReopen(peerId, threadId)) {
      return;
    }

    const value = await managers.dialogsStorage.canReopenTopic(peerId, threadId);
    if(currentPeerId !== peerId || currentThreadId !== threadId || canReopenTopic === value) {
      return;
    }

    canReopenTopic = value;
    applyState();
  };

  const isBotPhotoPromptPossible = (peerId: PeerId) => {
    if(!peerId?.isUser() || botPhotoPromptHidden.has(peerId)) {
      return false;
    }

    const user = apiManagerProxy.getUser(peerId.toUserId());
    return !!user?.pFlags?.bot && !!user.pFlags.bot_can_edit && !user.photo;
  };

  const ackedCanSetBotPhoto = async(peerId: PeerId): Promise<AckedResult<boolean>> => {
    if(!isBotPhotoPromptPossible(peerId)) {
      return {cached: true, result: Promise.resolve(false)};
    }

    const remembered = botPhotoPromptOpenedEmpty.get(peerId);
    if(remembered !== undefined) {
      return {cached: true, result: Promise.resolve(remembered)};
    }

    const acked = await managers.acknowledged.appMessagesManager.getDialogOnly(peerId);
    return {
      cached: acked.cached,
      result: acked.result.then((dialog) => {
        const openedEmpty = !dialog?.top_message;
        botPhotoPromptOpenedEmpty.set(peerId, openedEmpty);
        return openedEmpty;
      })
    };
  };

  const refreshCanSetBotPhoto = () => {
    const value = currentPeerId !== undefined &&
      isBotPhotoPromptPossible(currentPeerId) &&
      !!botPhotoPromptOpenedEmpty.get(currentPeerId);
    if(canSetBotPhoto === value) {
      return;
    }

    canSetBotPhoto = value;
    applyState();
  };

  // Desktop gives contacts and join requests precedence over other actions, even when a contact has no share-phone flag.
  const recomputePeerSettings = () => {
    const settings = currentSettings;
    const pFlags = settings?.pFlags;
    const peerId = currentPeerId;
    peerSettingsActions = [];
    requestChatInfo = undefined;
    botInviteInfo = undefined;
    if(!pFlags || peerId === undefined) {
      return;
    }

    const isUser = peerId.isUser();
    if(settings.bot_inviter_id && isUser && apiManagerProxy.getUser(peerId.toUserId())?.pFlags?.bot) {
      botInviteInfo = {
        inviterPeerId: settings.bot_inviter_id.toPeerId(false),
        ownerPeerId: settings.bot_owner_id?.toPeerId(false)
      };
      peerSettingsActions = botInviteActions;
      return;
    }

    if(isUser && apiManagerProxy.getUser(peerId.toUserId())?.pFlags?.contact) {
      if(pFlags.share_contact) {
        peerSettingsActions = actions.filter((action) => action.key === 'share_contact');
      }

      return;
    }

    if(isUser && settings.request_chat_title !== undefined && settings.request_chat_date !== undefined) {
      requestChatInfo = {
        peerId,
        title: settings.request_chat_title,
        date: settings.request_chat_date,
        isBroadcast: !!pFlags.request_chat_broadcast
      };
      return;
    }

    // a chat marked as spam: Block User and Not Spam under what happened, as tdesktop's bar; the archiving and
    // muting that came with the mark are undone by Not Spam
    if(isUser && pFlags.spam) {
      peerSettingsActions = [blockContactAction, notSpamAction];
      return;
    }

    peerSettingsActions = actions.filter((action) => {
      return action.key !== 'share_contact' && pFlags[action.key];
    });
  };

  /** Resolving the document can hit the network: this runs after the plate is up, not on the chat-open path */
  const refreshEmojiStatusNote = async() => {
    const peerId = currentPeerId;
    const status = peerId?.isUser() && peerSettingsActions.length && !isSpamBar() && !botInviteInfo ?
      apiManagerProxy.getUser(peerId.toUserId())?.emoji_status :
      undefined;

    let noteworthy: NoteworthyEmojiStatus | undefined;
    if(status && 'document_id' in status) {
      if(status._ === 'emojiStatusCollectible') {
        noteworthy = status;
      } else {
        const doc = await managers.appEmojiManager.getCustomEmojiDocument(status.document_id);
        const attribute = doc?.attributes.find((attr) => {
          return attr._ === 'documentAttributeCustomEmoji';
        }) as DocumentAttribute.documentAttributeCustomEmoji;
        // `text_color` identifies recolorable status emoji, which Desktop also excludes from the explanation.
        if(!attribute?.pFlags?.text_color) {
          noteworthy = status;
        }
      }
    }

    if(currentPeerId !== peerId || emojiStatus() === noteworthy) {
      return;
    }

    setEmojiStatus(noteworthy);
    topbar.setFloating();
  };

  const listenerSetter = new ListenerSetter();

  listenerSetter.add(rootScope)('dialogs_multiupdate', (dialogs) => {
    if(!currentThreadId || currentPeerId === undefined || !dialogs.get(currentPeerId)?.topics?.has(currentThreadId)) {
      return;
    }

    refreshCanReopenTopic();
  });

  listenerSetter.add(rootScope)('chat_update', (chatId) => {
    if(!currentThreadId || currentPeerId !== chatId.toPeerId(true)) {
      return;
    }

    refreshCanReopenTopic();
  });

  listenerSetter.add(rootScope)('contacts_update', (userId) => {
    if(currentPeerId !== userId.toPeerId(false)) {
      return;
    }

    recomputePeerSettings();
    applyState();
    refreshEmojiStatusNote();
  });

  listenerSetter.add(rootScope)('user_update', (userId) => {
    if(currentPeerId === userId.toPeerId(false)) {
      refreshEmojiStatusNote();
    }
  });

  listenerSetter.add(rootScope)('avatar_update', ({peerId}) => {
    if(currentPeerId !== peerId) {
      return;
    }

    refreshCanSetBotPhoto();
  });

  const unsetOwn = (peerId: PeerId) => {
    currentPeerId = peerId;
    currentThreadId = undefined;
    currentSettings = undefined;
    peerSettingsActions = [];
    requestChatInfo = undefined;
    botInviteInfo = undefined;
    canReopenTopic = false;
    canSetBotPhoto = false;
    setEmojiStatus(undefined);
    applyState();
  };

  const unset = (peerId: PeerId) => {
    unsetOwn(peerId);
    peerSettingsConsumer?.unset(peerId);
  };

  const set = (peerId: PeerId, settings: PeerSettings) => {
    const peerSettingsCallback = peerSettingsConsumer?.set(peerId, settings);

    return () => {
      currentPeerId = peerId;
      currentSettings = settings;
      recomputePeerSettings();
      chat.bubbles.setPeerSettings(peerId, settings);

      applyState();
      refreshEmojiStatusNote();
      peerSettingsCallback?.();
    };
  };

  const setPeerId = (peerId: PeerId) => {
    const threadId = chat.threadId;
    return Promise.all([
      managers.acknowledged.appProfileManager.getPeerSettings(peerId),
      ackedCanReopenTopic(peerId, threadId),
      ackedCanSetBotPhoto(peerId)
    ]).then(([peerSettingsAcked, canReopenAcked, canSetBotPhotoAcked]) => {
      return {
        cached: peerSettingsAcked.cached && canReopenAcked.cached && canSetBotPhotoAcked.cached,
        result: callbackify(
          Promise.all([peerSettingsAcked.result, canReopenAcked.result, canSetBotPhotoAcked.result]),
          ([peerSettings, canReopen, canSetPhoto]) => {
            const setPeerSettings = set(peerId, peerSettings);
            return () => {
              currentThreadId = threadId;
              canReopenTopic = canReopen;
              canSetBotPhoto = canSetPhoto;
              setPeerSettings();
            };
          }
        )
      };
    });
  };

  return {
    ...plate,
    destroy: () => {
      listenerSetter.removeAll();
      plate.destroy();
    },
    set,
    unset,
    setPeerId
  };
}
