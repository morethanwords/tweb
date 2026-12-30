import type {ChatRights} from '@appManagers/appChatsManager';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import ListenerSetter from '@helpers/listenerSetter';
import {ChannelParticipant, Chat, ChatAdminRights, ChatBannedRights} from '@layer';
import {AppManagers} from '@lib/managers';
import combineParticipantBannedRights from '@appManagers/utils/chats/combineParticipantBannedRights';
import hasRights from '@appManagers/utils/chats/hasRights';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {LangPackKey} from '@lib/langPack';
import SliderSuperTab from '@components/sliderTab';
import CheckboxFields, {CheckboxFieldsField} from '@components/checkboxFields';
import apiManagerProxy from '@lib/apiManagerProxy';
import {createEffect, createRoot, createSignal, onCleanup} from 'solid-js';
import {createStore} from 'solid-js/store';
import deepEqual from '@helpers/object/deepEqual';
import ButtonIcon from '@components/buttonIcon';
import throttle from '@helpers/schedulers/throttle';
import {PopupPeerButton} from '@components/popups/peer';
import noop from '@helpers/noop';
import confirmationPopup, {ConfirmationPopupRejectReason} from '@components/confirmationPopup';
import toastError from '@components/toastError';
import toggleDisability from '@helpers/dom/toggleDisability';
import {isParticipantCreator} from '@lib/appManagers/utils/chats/isParticipantAdmin';
import {CHAT_LEGACY_ADMIN_RIGHTS} from '@lib/appManagers/utils/chats/constants';
import {BANNED_RIGHTS_UNTIL_FOREVER} from '@lib/appManagers/constants';

type PermissionsCheckboxFieldsField = CheckboxFieldsField & {
  flags: ChatRights[],
  exceptionText: LangPackKey
};

export type AdministratorRightsCheckboxFieldsField = CheckboxFieldsField & {
  flags: ChatRights[]
};

export class ChatPermissions extends CheckboxFields<PermissionsCheckboxFieldsField> {
  protected chat: Chat.chat | Chat.channel;
  protected defaultBannedRights: ChatBannedRights.chatBannedRights | undefined;
  protected untilDate: number;

  constructor(private options: {
    chatId: ChatId,
    listenerSetter: ListenerSetter,
    appendTo: HTMLElement,
    participant?: ChannelParticipant.channelParticipantBanned,
    forChat?: boolean,
    onSomethingChanged?: () => void
  }, private managers: AppManagers) {
    super({
      listenerSetter: options.listenerSetter,
      fields: [],
      asRestrictions: true
    });

    this.construct();
  }

  public async construct() {
    const options = this.options;
    const peerId = options.chatId.toPeerId(true);
    const chat = this.chat = apiManagerProxy.getChat(options.chatId) as Chat.chat | Chat.channel;
    const isForum = apiManagerProxy.isForum(peerId);
    const defaultBannedRights = this.defaultBannedRights = chat.default_banned_rights;
    const rights: ChatBannedRights = options.participant ?
      combineParticipantBannedRights(chat as Chat.channel, options.participant.banned_rights) :
      defaultBannedRights ?? {_: 'chatBannedRights', pFlags: {}, until_date: 0};
    this.untilDate = rights.until_date || BANNED_RIGHTS_UNTIL_FOREVER;

    const mediaNested: PermissionsCheckboxFieldsField[] = [
      {flags: ['send_photos'], text: 'UserRestrictionsSendPhotos', exceptionText: 'UserRestrictionsNoSendPhotos'},
      {flags: ['send_videos'], text: 'UserRestrictionsSendVideos', exceptionText: 'UserRestrictionsNoSendVideos'},
      {flags: ['send_stickers', 'send_gifs'], text: 'UserRestrictionsSendStickers', exceptionText: 'UserRestrictionsNoSendStickers'},
      {flags: ['send_audios'], text: 'UserRestrictionsSendMusic', exceptionText: 'UserRestrictionsNoSendMusic'},
      {flags: ['send_docs'], text: 'UserRestrictionsSendFiles', exceptionText: 'UserRestrictionsNoSendDocs'},
      {flags: ['send_voices'], text: 'UserRestrictionsSendVoices', exceptionText: 'UserRestrictionsNoSendVoice'},
      {flags: ['send_roundvideos'], text: 'UserRestrictionsSendRound', exceptionText: 'UserRestrictionsNoSendRound'},
      {flags: ['embed_links'], text: 'UserRestrictionsEmbedLinks', exceptionText: 'UserRestrictionsNoEmbedLinks'},
      {flags: ['send_polls'], text: 'UserRestrictionsSendPolls', exceptionText: 'UserRestrictionsNoSendPolls'}
    ];

    const raw: (PermissionsCheckboxFieldsField | false)[] = [
      {flags: ['send_plain'], text: 'UserRestrictionsSend', exceptionText: 'UserRestrictionsNoSend'},
      {flags: ['send_media'], text: 'UserRestrictionsSendMedia', exceptionText: 'UserRestrictionsNoSendMedia', nested: mediaNested},
      {flags: ['invite_users'], text: 'UserRestrictionsInviteUsers', exceptionText: 'UserRestrictionsNoInviteUsers'},
      {flags: ['pin_messages'], text: 'UserRestrictionsPinMessages', exceptionText: 'UserRestrictionsNoPinMessages'},
      isForum && {flags: ['manage_topics'], text: 'CreateTopicsPermission', exceptionText: 'UserRestrictionsNoCreateTopics'},
      {flags: ['edit_rank'], text: options.forChat ? 'UserRestrictionsEditRank' : 'UserRestrictionsEditRankSingle', exceptionText: 'UserRestrictionsNoEditRank'},
      {flags: ['change_info'], text: 'UserRestrictionsChangeInfo', exceptionText: 'UserRestrictionsNoChangeInfo'}
    ];
    const v = raw.filter((item): item is PermissionsCheckboxFieldsField => !!item);


    const map: {[action in ChatRights]?: PermissionsCheckboxFieldsField} = {};
    v.push(...mediaNested);
    v.forEach((info) => {
      const mainFlag = info.flags[0];
      map[mainFlag] = info;
      info.checked = info.flags.every((flag) => hasRights(chat, flag, rights));
    });

    const sendMedia = map.send_media!;
    const embedLinks = map.embed_links!;
    const sendPlain = map.send_plain!;
    mediaNested.forEach((info) => info.nestedTo = sendMedia);
    sendMedia.toggleWith = {unchecked: mediaNested, checked: mediaNested};
    embedLinks.toggleWith = {checked: [sendPlain]};
    sendPlain.toggleWith = {unchecked: [embedLinks]};

    this.fields = v;

    for(const info of this.fields) {
      if(!options.forChat && info.flags.some((flag) => defaultBannedRights?.pFlags[flag as keyof ChatBannedRights.chatBannedRights['pFlags']])) {
        info.restrictionText = 'UserRestrictionsDisabled';
      } else if(getPeerActiveUsernames(chat as Chat.channel)[0] && (info.flags.includes('pin_messages') || info.flags.includes('change_info'))) {
        info.restrictionText = options.participant ? 'UserRestrictionsDisabled' : 'EditCantEditPermissionsPublic';
      }
    }

    for(const info of this.fields) {
      if(info.nestedTo) {
        continue;
      }

      const created = this.createField(info);
      if(created) {
        options.appendTo.append(...created.nodes);
      }
    }

    this.fields.forEach((field) => {
      const {checkboxField} = field;
      if(!checkboxField) return;
      (checkboxField.listenerSetter ?? this.listenerSetter).add(checkboxField.input)('change', () => {
        this.options?.onSomethingChanged?.();
      });
    });
  }

  public setUntilDate(untilDate: number) {
    this.untilDate = untilDate;
    this.options.onSomethingChanged?.();
  }

  public takeOut() {
    // * what no box here stands for (reactions, inline bots, games, linked chats…) stays as it was: a save changes
    // * only what the screen shows. The old umbrella of every kind of message is never sent (desktop)
    const rights: ChatBannedRights = {
      _: 'chatBannedRights',
      until_date: this.untilDate,
      pFlags: {...(this.options.participant?.banned_rights ?? this.defaultBannedRights)?.pFlags}
    };
    delete rights.pFlags.send_messages;

    const IGNORE_FLAGS: Set<ChatRights> = new Set([
      'send_media'
    ]);
    for(const info of this.fields) {
      const banned = !info.checkboxField?.checked;
      info.flags.forEach((flag) => {
        const key = flag as keyof ChatBannedRights['pFlags'];
        if(banned && !IGNORE_FLAGS.has(flag)) {
          rights.pFlags[key] = true;
        } else {
          delete rights.pFlags[key];
        }
      });
    }

    return rights;
  }
}

export class ChatAdministratorRights extends CheckboxFields<AdministratorRightsCheckboxFieldsField> {
  protected rights: ChatAdminRights | undefined;
  protected defaultBannedRights: ChatAdminRights;
  protected restrictionText: LangPackKey;

  constructor(private options: {
    chatId: ChatId,
    listenerSetter: ListenerSetter,
    appendTo: HTMLElement,
    participant?: ChannelParticipant.channelParticipantAdmin | ChannelParticipant.channelParticipantCreator,
    rights?: ChatAdminRights,
    chat?: Chat,
    canEdit?: boolean,
    onSomethingChanged?: () => void,
    fields?: AdministratorRightsCheckboxFieldsField[],
    canGrant?: (right: ChatRights) => boolean,
    preserveUnhandledRights?: boolean,
    /** What the admin has now, when `rights` offers more than that: a right with no box is kept, never given */
    existingRights?: ChatAdminRights,
    isBot?: boolean
  }) {
    super({
      listenerSetter: options.listenerSetter,
      fields: [],
      asRestrictions: true
    });

    this.construct();
  }

  public construct() {
    const options = this.options;
    const chat = options.chat as Chat.chat | Chat.channel;
    const isBroadcast = !!(chat as Chat.channel)?.pFlags.broadcast;
    const isForum = !!(chat as Chat.channel)?.pFlags.forum;
    const rights = this.rights = options.rights ?? (options.participant ? options.participant.admin_rights : undefined);

    // * an admin gives only what is their own, not what every member has (desktop, Android)
    const ownRights = chat?.pFlags.creator ? undefined : chat?.admin_rights;

    const manageMessagesNested: AdministratorRightsCheckboxFieldsField[] | undefined = isBroadcast ? [
      {flags: ['post_messages'], text: 'EditAdminPostMessages'},
      {flags: ['edit_messages'], text: 'EditAdminEditMessages'},
      {flags: ['delete_messages'], text: 'EditAdminDeleteMessages'}
    ] : undefined;

    const hasStories = chat?._ === 'channel';
    const manageStoriesNested: AdministratorRightsCheckboxFieldsField[] | undefined = hasStories ? [
      {flags: ['post_stories'], text: 'AdminRights.PostStories'},
      {flags: ['edit_stories'], text: 'AdminRights.EditStories'},
      {flags: ['delete_stories'], text: 'AdminRights.DeleteStories'}
    ] : undefined;

    const isCreator = isParticipantCreator(options.participant);
    const manageMessagesNestedKey: ChatRights = 'post_messages_nested' as any;
    const manageStoriesNestedKey: ChatRights = 'post_stories_nested' as any;
    const rawFields: (AdministratorRightsCheckboxFieldsField | false)[] = options.fields?.map((field) => ({
      ...field,
      flags: [...field.flags]
    })) || [
      {flags: ['change_info'], text: isBroadcast ? 'EditAdminChangeChannelInfo' : 'EditAdminChangeGroupInfo'},
      {flags: ['manage_welcome_messages'], text: options.isBot ?
        (isBroadcast ? 'AdminRights.SendWelcomeMessages' : 'AdminRights.GroupSendWelcomeMessages') :
        'AdminRights.ManageWelcomeMessages'},
      isBroadcast && {flags: [manageMessagesNestedKey], text: 'AdminRights.ManageMessages', nested: manageMessagesNested},
      !isBroadcast && {flags: ['delete_messages'], text: isBroadcast ? 'EditAdminDeleteMessages' : 'EditAdminGroupDeleteMessages'},
      !isBroadcast && {flags: ['ban_users'], text: 'EditAdminBanUsers'},
      !isBroadcast && {
        flags: ['invite_users'],
        text: chat?.default_banned_rights?.pFlags.invite_users ? 'GroupAddMembers' : 'EditAdminAddUsersViaLink'
      },
      !isBroadcast && {flags: ['pin_messages'], text: 'EditAdminPinMessages'},
      isForum && {flags: ['manage_topics'], text: 'ManageTopicsPermission'},
      hasStories && {flags: [manageStoriesNestedKey], text: 'AdminRights.ManageStories', nested: manageStoriesNested},
      {flags: ['manage_call'], text: isBroadcast ? 'StartVoipChatPermission' : 'Channel.EditAdmin.ManageCalls'},
      !isBroadcast && {flags: ['manage_ranks'], text: 'EditAdminManageRanks', checked: rights || chat._ !== 'chat' ? undefined : false},
      isBroadcast && {flags: ['invite_users'], text: 'Channel.EditAdmin.PermissionInviteSubscribers'},
      isBroadcast && {flags: ['manage_direct_messages'], text: 'Channel.EditAdmin.ManageDirectMessages'},
      !isBroadcast && {flags: ['anonymous'], text: 'EditAdminSendAnonymously', checked: rights ? undefined : false},
      {flags: ['add_admins'], text: 'EditAdminAddAdmins', checked: rights ? undefined : isCreator},
      isBroadcast && {flags: ['ban_users'], text: 'EditAdminBanUsers'}
    ];

    const map: {[action in ChatRights]?: AdministratorRightsCheckboxFieldsField} = {};
    const v = rawFields.filter((item): item is AdministratorRightsCheckboxFieldsField => !!item);
    if(manageMessagesNested) v.push(...manageMessagesNested);
    if(manageStoriesNested) v.push(...manageStoriesNested);
    v.forEach((info) => {
      const mainFlag = info.flags[0];
      map[mainFlag] = info;
      info.checked ??= options.canGrant ?
        !!rights?.pFlags[mainFlag as keyof ChatAdminRights['pFlags']] :
        hasRights(chat, mainFlag, rights ?? ownRights);
    });

    const manageMessagesParent = map[manageMessagesNestedKey];
    if(manageMessagesNested && manageMessagesParent) {
      manageMessagesNested.forEach((info) => info.nestedTo = manageMessagesParent);
      manageMessagesParent.toggleWith = {unchecked: manageMessagesNested, checked: manageMessagesNested};
    }

    const manageStoriesParent = map[manageStoriesNestedKey];
    if(manageStoriesNested && manageStoriesParent) {
      manageStoriesNested.forEach((info) => info.nestedTo = manageStoriesParent);
      manageStoriesParent.toggleWith = {unchecked: manageStoriesNested, checked: manageStoriesNested};
    }

    this.fields = v;

    const CREATOR_EXCEPTIONS: Set<ChatRights> = new Set([
      'anonymous'
    ]);

    for(const info of this.fields) {
      const mainFlag = info.flags[0];
      if(!options.canEdit) {
        info.restrictionText = 'EditAdminCantEdit';
      } else if(options.canGrant ?
        !options.canGrant(mainFlag) :
        (isCreator && !CREATOR_EXCEPTIONS.has(mainFlag as ChatRights)) || !hasRights(chat, mainFlag, ownRights)
      ) {
        info.restrictionText = 'EditCantEditPermissions';
      }
    }

    for(const info of this.fields) {
      if(info.nestedTo) {
        continue;
      }

      const created = this.createField(info);
      if(created) {
        options.appendTo.append(...created.nodes);
      }
    }

    this.fields.forEach((field) => {
      const {checkboxField} = field;
      if(!checkboxField) return;
      (checkboxField.listenerSetter ?? this.listenerSetter).add(checkboxField.input)('change', () => {
        this.options?.onSomethingChanged?.();
      });
    });
  }

  public takeOut() {
    let rights: ChatAdminRights = {
      _: 'chatAdminRights',
      pFlags: this.options.preserveUnhandledRights ?
        {...(this.options.existingRights ?? this.rights)?.pFlags} :
        {}
    };

    for(const info of this.fields) {
      info.flags.forEach((flag) => {
        delete rights.pFlags[flag as keyof ChatAdminRights['pFlags']];
      });
      // * the switch over a group of rights is no right itself: it would count as a change nobody made
      if(!info.checkboxField?.checked || info.nested) {
        continue;
      }

      info.flags.forEach((flag) => {
        // @ts-ignore
        rights.pFlags[flag] = true;
      });
    }

    if(
      this.rights?.pFlags.manage_linked_peers &&
      !this.fields.some((field) => {
        return field.flags.includes('manage_linked_peers');
      })
    ) {
      rights.pFlags.manage_linked_peers = true;
    }

    // Keep the participant an administrator even when every visible right is
    // disabled. An actually empty rights object is reserved for dismissal.
    rights.pFlags.other = true;

    // a basic group's form has no switch for the topics
    if(
      this.options.chat?._ === 'chat' &&
      deepEqual({...rights, pFlags: {...rights.pFlags, manage_topics: true}}, CHAT_LEGACY_ADMIN_RIGHTS)
    ) {
      rights = CHAT_LEGACY_ADMIN_RIGHTS;
    }

    return rights;
  }
}

type CreateSolidTabStateProps = {
  tab: SliderSuperTab,
  save: () => Promise<any>,
  getErrorLangKey?: (err: ApiError) => LangPackKey,
  alwaysShowSave?: boolean,
  unsavedConfirmationProps?: Partial<Pick<Parameters<typeof confirmationPopup>[0], 'titleLangKey' | 'descriptionLangKey' | 'button'>>
};

export const createSolidTabState = <StateStore extends object>({tab, save, getErrorLangKey, alwaysShowSave, unsavedConfirmationProps = {}}: CreateSolidTabStateProps) => createRoot((dispose) => {
  tab.middlewareHelper.get().onDestroy(dispose);

  const initialState: StateStore = {} as any;

  const [store, set] = createStore<StateStore>({} as StateStore);
  const [saveIcon, setSaveIcon] = createSignal<HTMLElement>(ButtonIcon('check primary appear-zoom', {ariaLabel: 'Save'}));
  const [saving, setSaving] = createSignal(false);
  const [valid, setValid] = createSignal(true);

  const [hasChanges, setHasChanges] = createSignal(false);
  const throttledSetHasChanges = throttle(setHasChanges, 200, true);

  createEffect(() => {
    throttledSetHasChanges(!deepEqual(store, initialState));
  });

  createEffect(() => {
    if(!saveIcon()) return;

    saveIcon().classList.toggle(
      'appear-zoom--active',
      hasChanges() || !!alwaysShowSave
    );
  });

  createEffect(() => {
    toggleDisability(saveIcon(), !valid() || saving());
  });

  const saveChanges = async() => {
    setSaving(true);
    try {
      await save();
      dispose();
    } catch(err) {
      setSaving(false);
      // * a confirmation cancelled inside `save` rejects with nothing
      if(err) {
        toastError(err as ApiError, 'tab save error', tab.managers, getErrorLangKey?.(err as ApiError));
      }

      throw err;
    }
  };

  const initiateSaving = async() => {
    await saveChanges();
    tab.close();
  };

  const detach = attachClickEvent(saveIcon(), initiateSaving);
  onCleanup(detach);

  tab.isConfirmationNeededOnClose = async() => {
    if(!hasChanges() || saving()) return;

    const saveButton: PopupPeerButton = unsavedConfirmationProps.button || {
      langKey: 'Save'
    };

    try {
      await confirmationPopup({
        button: saveButton,
        buttons: [
          saveButton,
          {isCancel: true, langKey: 'Discard'}
        ],
        titleLangKey: 'UnsavedChanges',
        descriptionLangKey: 'UnsavedChangesDescription',
        ...unsavedConfirmationProps,
        rejectWithReason: true
      });

      // * the slider closes the tab itself after this: closed here too, it would take the tab under it along
      await saveChanges();
    } catch(_reason: any) {
      const reason: ConfirmationPopupRejectReason = _reason;

      if(reason !== 'canceled') {
        throw new Error();
      }
    }
  };

  onCleanup(() => {
    tab.isConfirmationNeededOnClose = noop;
  });

  return {
    setInitial: (state: Partial<StateStore>) => {
      Object.assign(initialState, state);
      set(state as any);
    },

    /** What the server has taken: the store is left alone, it may have been changed since */
    setSaved: (state: Partial<StateStore>) => {
      Object.assign(initialState, state);
    },

    saved: initialState as Readonly<StateStore>,
    store,
    set,
    saveIcon,

    saving,

    valid,
    setValid,

    hasChanges,

    dispose,

    save: initiateSaving
  };
});
