import type {MyDocument} from '@appManagers/appDocsManager';
import showStickersPopup from '@components/popups/stickers';
import rootScope from '@lib/rootScope';
import createContextMenu from '@helpers/dom/createContextMenu';
import findUpClassName from '@helpers/dom/findUpClassName';
import showNewMediaPopup from '@components/popups/newMedia';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import ChatInput from '@components/chat/input';
import {copyTextToClipboard} from '@helpers/clipboard';
import {getEmojiFromElement} from '@components/emoticonsDropdown/tabs/emoji';
import {getServerTime} from '@stores/serverTime';
import {toastNew} from '@components/toast';
import {DocumentAttribute, EmojiStatus, InputStickerSet} from '@layer';

export default function createStickersContextMenu({
  listenTo,
  getChatInput,
  isPack,
  verifyRecent,
  appendTo,
  isEmojis,
  isGif,
  canHaveEmojiTimer,
  canViewPack,
  onContextMenu,
  onOpen,
  onClose,
  onSend
}: {
  listenTo: HTMLElement,
  // * the composer the menu's sends go through, as it is when the menu opens: a menu outlives the chat it was made in
  // * (the emoji panel's is one for every chat and the stories viewer)
  getChatInput?: () => ChatInput,
  isPack?: boolean,
  verifyRecent?: (target: HTMLElement) => boolean,
  appendTo?: HTMLElement,
  isEmojis?: boolean,
  isGif?: boolean,
  canHaveEmojiTimer?: boolean,
  canViewPack?: boolean,
  onContextMenu?: (event: MouseEvent | TouchEvent) => {
    cleanup: () => void,
    onMenuOpen?: (menu: HTMLElement) => void
  } | void,
  onOpen?: () => any,
  onClose?: () => any,
  onSend?: () => any
}) {
  let target: HTMLElement, doc: MyDocument, chatInput: ChatInput;
  let contextMenuAddon: {
    cleanup: () => void,
    onMenuOpen?: (menu: HTMLElement) => void
  };
  const verifyFavoriteSticker = async(toAdd: boolean) => {
    const favedStickers = await (isGif ? rootScope.managers.acknowledged.appGifsManager.getGifs() : rootScope.managers.acknowledged.appStickersManager.getFavedStickersStickers());
    if(!favedStickers.cached) {
      return false;
    }

    const found = (await favedStickers.result).some((_doc) => _doc.id === doc.id);
    return toAdd ? !found : found;
  };

  const updateEmojiStatus = (emojiStatus: EmojiStatus) => {
    rootScope.managers.appUsersManager.updateEmojiStatus(emojiStatus).then(() => {
      toastNew({langPackKey: 'SetAsEmojiStatusInfo'});
    });
  };

  const updateEmojiStatusUntil = async(duration: number) => {
    updateEmojiStatus({
      _: 'emojiStatus',
      document_id: doc.id,
      // * the end is by the server's clock, as it takes it off by that (and so does the worker)
      until: getServerTime() + duration
    });
  };

  let buttons: ButtonMenuItemOptionsVerifiable[] = isEmojis ? [{
    icon: 'copy',
    text: 'Copy',
    onClick: () => {
      if(doc) {
        copyTextToClipboard(doc.stickerEmojiRaw, target.outerHTML);
      } else {
        copyTextToClipboard(getEmojiFromElement(target).emoji);
      }
    }
  }, {
    icon: 'stickers_face',
    text: 'ViewPackPreview',
    onClick: () => {
      const attribute = doc.attributes.find((attr) => attr._ === 'documentAttributeCustomEmoji') as DocumentAttribute.documentAttributeCustomEmoji;
      const inputStickerSet = attribute.stickerset as InputStickerSet.inputStickerSetID;
      showStickersPopup(inputStickerSet, true, chatInput);
    },
    verify: () => !!(canViewPack && doc)
  }, {
    icon: 'smile',
    text: 'SetAsEmojiStatus',
    onClick: () => {
      updateEmojiStatus({
        _: 'emojiStatus',
        document_id: doc.id
      });
    },
    verify: () => !!(rootScope.premium && doc)
  }, {
    icon: 'delete',
    text: 'DeleteFromRecent',
    onClick: () => rootScope.managers.appEmojiManager.deleteRecentEmoji(getEmojiFromElement(target)),
    verify: () => verifyRecent?.(target) ?? false
  }] : [{
    icon: 'stickers',
    text: 'Context.ViewStickerSet',
    onClick: () => showStickersPopup(doc.stickerSetInput, false, chatInput),
    verify: () => !isPack && !isGif
  }, {
    icon: isGif ? 'gifs' : 'favourites',
    text: isGif ? 'SaveToGIFs' : 'AddToFavorites',
    onClick: () => isGif ? rootScope.managers.appGifsManager.saveGif(doc.id, false) : rootScope.managers.appStickersManager.faveSticker(doc.id, false),
    verify: () => verifyFavoriteSticker(true)
  }, {
    icon: isGif ? 'crossgif' : 'crossstar',
    text: isGif ? 'Message.Context.RemoveGif' : 'DeleteFromFavorites',
    onClick: () => isGif ? rootScope.managers.appGifsManager.saveGif(doc.id, true) : rootScope.managers.appStickersManager.faveSticker(doc.id, true),
    verify: () => verifyFavoriteSticker(false)
  }, {
    icon: 'delete',
    text: 'DeleteFromRecent',
    onClick: () => rootScope.managers.appStickersManager.saveRecentSticker(doc.id, true),
    verify: () => verifyRecent?.(target) ?? false
  }, {
    icon: 'edit',
    text: 'Chat.Send.WithCaption',
    onClick: () => {
      onSend?.();
      showNewMediaPopup(chatInput.chat, [], 'media', false, doc);
    },
    verify: () => !!(isGif && chatInput && chatInput.chat.peerId)
  }, {
    icon: 'mute',
    text: 'Chat.Send.WithoutSound',
    onClick: () => {
      onSend?.();
      return chatInput.emoticonsDropdown.sendDocId({
        document: doc.id,
        clearDraft: false,
        silent: true,
        target
      });
    },
    verify: () => !!(chatInput && chatInput.chat.peerId && chatInput.chat.peerId !== rootScope.myId)
  }, {
    icon: 'schedule',
    text: 'Chat.Send.ScheduledMessage',
    onClick: () => {
      if(!chatInput.handOffForQuickSend()) return;
      // Capture the turn after hand-off advances it so the scheduled send leaves any newer dictation alone.
      const dictationTurn = chatInput.getDictationTurn();
      chatInput.scheduleSending(
        () => chatInput.sendMessageWithDocument({document: doc, target, dictationTurn}),
        undefined,
        undefined,
        dictationTurn
      );
    },
    verify: () => chatInput && !!chatInput.chat.peerId && !chatInput.chat.starsAmount
  }];

  if(canHaveEmojiTimer) buttons = [{
    text: 'SetEmojiStatusUntil1Hour',
    onClick: () => updateEmojiStatusUntil(3600),
    verify: () => canHaveEmojiTimer
  }, {
    text: 'SetEmojiStatusUntil2Hours',
    onClick: () => updateEmojiStatusUntil(3600 * 2),
    verify: () => canHaveEmojiTimer
  }, {
    text: 'SetEmojiStatusUntil8Hours',
    onClick: () => updateEmojiStatusUntil(3600 * 8),
    verify: () => canHaveEmojiTimer
  }, {
    text: 'SetEmojiStatusUntil2Days',
    onClick: () => updateEmojiStatusUntil(3600 * 24 * 2),
    verify: () => canHaveEmojiTimer
  }];

  return createContextMenu({
    listenTo: listenTo,
    appendTo,
    findElement: (e) => {
      contextMenuAddon?.cleanup();
      contextMenuAddon = onContextMenu?.(e) || undefined;
      target = e.target as HTMLElement;
      if(isEmojis) {
        const superEmoji = findUpClassName(target, 'super-emoji');
        if(superEmoji) {
          target = superEmoji.firstElementChild as HTMLElement;
        } else {
          target = findUpClassName(target, 'emoji') || findUpClassName(target, 'custom-emoji');
        }
      } else if(isGif) {
        target = findUpClassName(e.target, 'gif');
      } else {
        target = findUpClassName(e.target, 'media-sticker-wrapper');
      }

      return target;
    },
    onOpen: async() => {
      chatInput = getChatInput?.();
      doc = await rootScope.managers.appDocsManager.getDoc(target.dataset.docId);
      return onOpen?.();
    },
    onClose: () => {
      contextMenuAddon?.cleanup();
      contextMenuAddon = undefined;
      onClose?.();
    },
    onOpenAfter: (element) => {
      contextMenuAddon?.onMenuOpen?.(element);
    },
    buttons
  });
}
