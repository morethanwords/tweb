import {StickerSet} from '@layer';
import ButtonIcon from '@components/buttonIcon';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import I18n, {i18n} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import {appSettings, setAppSettings} from '@stores/appSettings';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const hiddenKey = (isEmoji?: boolean) => isEmoji ? 'hiddenGroupEmojiSets' as const : 'hiddenGroupSets' as const;

export function isGroupSetHidden(chatId: ChatId, set: StickerSet.stickerSet, isEmoji?: boolean) {
  return appSettings.stickers[hiddenKey(isEmoji)]?.['' + chatId] === '' + set.id;
}

export function setGroupSetHidden(
  chatId: ChatId,
  set: StickerSet.stickerSet,
  isEmoji: boolean,
  hidden: boolean
) {
  // the store merges objects rather than replacing them, so un-hiding has to write the key
  // as undefined — handing it a smaller object would leave the old entry in place
  setAppSettings('stickers', hiddenKey(isEmoji), {
    ['' + chatId]: hidden ? '' + set.id : undefined
  });
}

export function getGroupSetTitle(set: StickerSet.stickerSet, isEmoji?: boolean) {
  return set ?
    wrapEmojiText(set.title) :
    i18n(isEmoji ? 'GroupEmojiPack' : 'GroupStickers');
}

export function openGroupSetTab(chatId: ChatId, isEmoji: boolean) {
  const {appSidebarRight, tabs: {AppGroupStickersTab}} = hotReloadGuard;

  // the same tab serves both variants: compare the payload, not only the instance
  const current = appSidebarRight.getHistory().slice(-1)[0];
  if(
    current instanceof AppGroupStickersTab &&
    current.payload?.chatId === chatId &&
    !!current.payload?.isEmoji === isEmoji
  ) {
    appSidebarRight.toggleSidebar(true);
    return;
  }

  appSidebarRight.createTab(AppGroupStickersTab).open({chatId, isEmoji});
  appSidebarRight.toggleSidebar(true);
}

export function createGroupSetHeaderButton(options: {
  canEdit: boolean,
  hidden: boolean,
  isEmoji?: boolean,
  onClick: () => void
}) {
  const {canEdit, hidden} = options;
  const button = ButtonIcon(
    canEdit ? 'settings' : (hidden ? 'add' : 'hide'),
    {noRipple: true}
  );
  button.setAttribute('aria-label', I18n.format(
    canEdit ?
      (options.isEmoji ? 'GroupEmojiPack' : 'GroupStickers') :
      (hidden ? 'Show' : 'Hide'),
    true
  ));

  attachClickEvent(button, (event) => {
    event.stopPropagation();
    options.onClick();
  });

  return button;
}
