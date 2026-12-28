import I18n, {LangPackKey} from '@lib/langPack';
import {ApiLimitType} from '@appManagers/apiManagerMethods';
import rootScope from '@lib/rootScope';
import showPeerPopup, {PopupPeerButton} from '@components/popups/peer';
import LimitLine from '@components/limit';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

type LimitStrings = {
  title: LangPackKey,
  description: LangPackKey,
  descriptionPremium: LangPackKey,
  descriptionLocked: LangPackKey,
  icon: Icon,
  format?: (limit: number) => string
};

const PIN_LIMIT: LimitStrings = {
  title: 'LimitReached',
  description: 'LimitReachedPinDialogs',
  descriptionPremium: 'LimitReachedPinDialogsPremium',
  descriptionLocked: 'LimitReachedPinDialogsLocked',
  icon: 'limit_pin_filled'
};

const a = {
  pin: PIN_LIMIT,
  folderPin: PIN_LIMIT,
  folders: {
    title: 'LimitReached',
    description: 'LimitReachedFolders',
    descriptionPremium: 'LimitReachedFoldersPremium',
    descriptionLocked: 'LimitReachedFoldersLocked',
    icon: 'limit_folders'
  },
  folderPeers: {
    title: 'LimitReached',
    description: 'LimitReachedChatInFolders',
    descriptionPremium: 'LimitReachedChatInFoldersPremium',
    descriptionLocked: 'LimitReachedChatInFoldersLocked',
    icon: 'limit_folders'
  },
  chatlistInvites: {
    title: 'LimitReached',
    description: 'LimitReachedSharedFolderInvites',
    descriptionPremium: 'LimitReachedSharedFolderInvitesPremium',
    descriptionLocked: 'LimitReachedSharedFolderInvitesLocked',
    icon: 'limit_link'
  },
  chatlistsJoined: {
    title: 'LimitReached',
    description: 'LimitReachedSharedFolders',
    descriptionPremium: 'LimitReachedSharedFoldersPremium',
    descriptionLocked: 'LimitReachedSharedFoldersLocked',
    icon: 'limit_folders'
  },
  savedPin: PIN_LIMIT,
  channels: {
    title: 'LimitReached',
    description: 'LimitReachedCommunities',
    descriptionPremium: 'LimitReachedCommunitiesPremium',
    descriptionLocked: 'LimitReachedCommunitiesLocked',
    icon: 'limit_chat_filled'
  },
  links: {
    title: 'LimitReached',
    description: 'LimitReachedPublicLinks',
    descriptionPremium: 'LimitReachedPublicLinksPremium',
    descriptionLocked: 'LimitReachedPublicLinksLocked',
    icon: 'limit_link'
  },
  uploadFileParts: {
    title: 'LimitReached',
    description: 'LimitReachedFileSize',
    descriptionPremium: 'LimitReachedFileSizePremium',
    descriptionLocked: 'LimitReachedFileSizeLocked',
    icon: 'limit_file_filled',
    // * parts of 512 KB, told in round gigabytes as in tdesktop
    format: (parts) => I18n.format('FileSize.GB', true, [Math.round(parts / 2000)])
  }
} satisfies Partial<Record<ApiLimitType, LimitStrings>>;

export type LimitPopupContext = {
  body: HTMLElement,
  buttons: PopupPeerButton[],
  show: () => void,
  hide: () => void,
  onCloseAfterTimeout: (callback: () => void) => void
};

export default async function showLimitPopup(
  type: keyof typeof a,
  popupRef?: (context: LimitPopupContext) => void,
  /** Over the limit of Premium too, which is not offered then */
  isOverPremium?: boolean
) {
  const feature: PremiumPromoFeatureType = 'double_limits';

  const strings: LimitStrings = a[type];
  const [appConfig, ...limits] = await Promise.all([
    rootScope.managers.apiManager.getAppConfig(),
    ...[false, true].map((v) => rootScope.managers.apiManager.getLimit(type, v))
  ]);
  const isLocked = appConfig.premium_purchase_blocked;
  const isPremium = isLocked ? undefined : isOverPremium || rootScope.premium;
  const [limit, limitPremium] = limits.map((limit) => strings.format?.(limit) ?? limit);

  const buttons: PopupPeerButton[] = isPremium === undefined ? [{
    langKey: 'LimitReached.Ok',
    isCancel: true
  }] : (isPremium ? [{
    langKey: 'OK',
    isCancel: true
  }] : [{
    langKey: 'IncreaseLimit',
    callback: () => {
      hotReloadGuard.showPremiumPopup({feature});
    },
    iconRight: 'premium_double_filled'
  }, {
    langKey: 'Cancel',
    isCancel: true
  }]);

  const limitLine = new LimitLine({
    limitPremium,
    hint: {
      icon: strings.icon,
      content: '' + (isPremium ? limitPremium : limit)
    }
  });

  if(isPremium !== undefined) {
    limitLine.setProgress(isPremium ? 1 : 0.5);
  } else {
    limitLine.container.querySelector('.limit-line')?.remove();
  }

  const body = popupRef ? document.createElement('div') : undefined;
  body?.classList.add('popup-body');

  let onCloseAfterTimeout: () => void;
  const handle = showPeerPopup('popup-limit', {
    buttons,
    descriptionLangKey: isPremium === undefined ? strings.descriptionLocked : (isPremium ? strings.descriptionPremium : strings.description),
    descriptionLangArgs: isPremium ? [limitPremium] : [limit, limitPremium],
    titleLangKey: strings.title,
    contentBefore: limitLine.container,
    content: body,
    deferShow: !!popupRef,
    onCloseAfterTimeout: () => onCloseAfterTimeout?.()
  });

  limitLine._setHintActive();

  if(popupRef && body) {
    popupRef({
      body,
      buttons,
      show: handle.show,
      hide: handle.hide,
      onCloseAfterTimeout: (callback) => onCloseAfterTimeout = callback
    });
  }
}
