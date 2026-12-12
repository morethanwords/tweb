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
import {toastNew} from '@components/toast';
import formatUserPhone from '@components/wrappers/formatUserPhone';
import {formatFullSentTime} from '@helpers/date';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapEmojiStatus from '@components/wrappers/emojiStatus';
import createMiddleware from '@helpers/solid/createMiddleware';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import {AckedResult} from '@lib/superMessagePort';
import {Accessor, createSignal, For, Show} from 'solid-js';
import TopbarPlate, {createTopbarPlate, TopbarPlateController} from '@components/chat/topbarPlate';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {hotListen} from '@helpers/hotModule';

type PeerSettingsKey = keyof PeerSettings['pFlags'];

type ActionKey = PeerSettingsKey | 'reopen_topic' | 'set_bot_photo';

type ActionDef = {
  key: ActionKey,
  onClick: () => void,
  danger?: boolean,
  icon?: Icon,
  keepCase?: boolean
};

type PeerSettingsActionDef = ActionDef & {key: PeerSettingsKey};

type NoteworthyEmojiStatus = EmojiStatus.emojiStatus | EmojiStatus.emojiStatusCollectible;

type RequestChatInfo = {
  peerId: PeerId,
  title: string,
  date: number,
  isBroadcast: boolean
};

const LANG_KEY_MAP: {[key in ActionKey]?: LangPackKey} = {
  add_contact: 'AddContact',
  autoarchived: 'Unarchive',
  block_contact: 'BlockUser',
  report_spam: 'DeleteReportSpam',
  share_contact: 'ShareMyPhoneNoCaps',
  reopen_topic: 'RestartTopic',
  set_bot_photo: 'SetProfilePhoto'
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
  canClose: Accessor<boolean>,
  onClose: () => void,
  onRequestChatClick: (info: RequestChatInfo) => void
}) {
  return (
    <Show
      keyed
      when={props.requestChat()}
      fallback={
        <>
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
          {/* keyed for the same reason as the join-request line: the note is built
              imperatively, so a swap between two statuses has to rebuild it */}
          <Show keyed when={props.emojiStatus()}>
            {(status) => {
              const middleware = createMiddleware().get();
              const emoji = document.createElement('span');
              wrapEmojiStatus({emojiStatus: status, wrapOptions: {middleware}}).then((wrapped) => {
                if(middleware()) emoji.replaceWith(wrapped);
              });

              const link = document.createElement('a');
              link.append(i18n('BoostingPremium'));
              attachClickEvent(link, () => hotReloadGuard.showPremiumPopup({feature: 'emoji_status'}));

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
  const [canClose, setCanClose] = createSignal(false);
  const [disabled, setDisabled] = createSignal(false);

  let currentPeerId: PeerId | undefined;
  let currentThreadId: number | undefined;
  let currentSettings: PeerSettings | undefined;
  let peerSettingsActions: PeerSettingsActionDef[] = [];
  let requestChatInfo: RequestChatInfo | undefined;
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

  const actions: PeerSettingsActionDef[] = [{
    key: 'autoarchived',
    onClick: () => {
      freeze(managers.appProfileManager.unarchiveFromSettingsBar(currentPeerId));
    }
  }, {
    key: 'block_contact',
    onClick: () => {
      topbar.blockUser(
        peerSettingsActions.some((action) => action.key === 'report_spam'),
        true,
        (promise) => freeze(promise)
      );
    },
    danger: true
  }, {
    key: 'add_contact',
    onClick: () => topbar.addContact()
  }, {
    key: 'share_contact',
    onClick: async() => {
      const peerId = currentPeerId;
      const userId = peerId.toUserId();
      const myPhone = apiManagerProxy.getUser(rootScope.myId.toUserId())?.phone;
      await confirmationPopup({
        titleLangKey: 'ShareYouPhoneNumberTitle',
        descriptionLangKey: 'AreYouSureShareMyContactInfoUser',
        descriptionLangArgs: [
          myPhone ? formatUserPhone(myPhone) : '',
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
      if(peerId.isUser()) {
        actions.find((action) => action.key === 'block_contact').onClick();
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

  const reopenTopicAction: ActionDef = {
    key: 'reopen_topic',
    onClick: () => {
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
      botPhotoPromptHidden.add(currentPeerId);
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
      buttons()?.length > 1 && 'is-multiple',
      buttons()?.length === 1 && !canClose() && 'is-single'
    ),
    onVisibilityChange: () => topbar.setFloating(),
    render: () => (
      <ActionsPlateBody
        buttons={buttons}
        requestChat={requestChat}
        emojiStatus={emojiStatus}
        canClose={canClose}
        onClose={onClose}
        onRequestChatClick={showRequestChatInfoPopup}
      />
    )
  });

  const applyState = () => {
    setRequestChat(requestChatInfo);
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

  const supportsTopicReopen = (peerId: PeerId, threadId: number) => {
    return !!threadId && !!peerId?.isAnyChat() && chat.type === ChatType.Chat;
  };

  const ackedCanReopenTopic = (peerId: PeerId, threadId: number): Promise<AckedResult<boolean>> => {
    if(!supportsTopicReopen(peerId, threadId)) {
      return Promise.resolve({cached: true, result: Promise.resolve(false)});
    }

    return managers.acknowledged.dialogsStorage.canReopenTopic(peerId, threadId);
  };

  const refreshCanReopenTopic = async() => {
    const peerId = currentPeerId, threadId = currentThreadId;
    if(!supportsTopicReopen(peerId, threadId)) {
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
    const value = isBotPhotoPromptPossible(currentPeerId) &&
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
    peerSettingsActions = [];
    requestChatInfo = undefined;
    if(!pFlags) {
      return;
    }

    const isUser = currentPeerId.isUser();
    if(isUser && apiManagerProxy.getUser(currentPeerId.toUserId())?.pFlags?.contact) {
      if(pFlags.share_contact) {
        peerSettingsActions = actions.filter((action) => action.key === 'share_contact');
      }

      return;
    }

    if(isUser && settings.request_chat_title !== undefined) {
      requestChatInfo = {
        peerId: currentPeerId,
        title: settings.request_chat_title,
        date: settings.request_chat_date,
        isBroadcast: !!pFlags.request_chat_broadcast
      };
      return;
    }

    peerSettingsActions = actions.filter((action) => {
      return action.key !== 'share_contact' && pFlags[action.key];
    });
  };

  /** Resolving the document can hit the network: this runs after the plate is up, not on the chat-open path */
  const refreshEmojiStatusNote = async() => {
    const peerId = currentPeerId;
    const status = peerId?.isUser() && peerSettingsActions.length ?
      apiManagerProxy.getUser(peerId.toUserId())?.emoji_status :
      undefined;

    let noteworthy: NoteworthyEmojiStatus;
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
    if(!currentThreadId || !dialogs.get(currentPeerId)?.topics?.has(currentThreadId)) {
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
