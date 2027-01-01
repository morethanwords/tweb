import type {MyDocument} from '@appManagers/appDocsManager';
import {SPOILER_VISIBLE} from '@helpers/dom/linkPress';
import MEDIA_MIME_TYPES_SUPPORTED from '@environment/mediaMimeTypesSupport';
import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import findUpClassName from '@helpers/dom/findUpClassName';
import findUpTag from '@helpers/dom/findUpTag';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import mediaSizes from '@helpers/mediaSizes';
import SearchListLoader from '@helpers/searchListLoader';
import {Message, MessageMedia, WebPage} from '@layer';
import confirmationPopup from '@components/confirmationPopup';
import appDownloadManager from '@lib/appDownloadManager';
import {MyMessage} from '@appManagers/appMessagesManager';
import {MyPhoto} from '@appManagers/appPhotosManager';
import canSaveMessageMedia from '@appManagers/utils/messages/canSaveMessageMedia';
import {getMediaFromMessageOrRich} from '@appManagers/utils/messages/getMediaFromMessage';
import {getRichMessageFile} from '@appManagers/utils/richMessage/getRichMessageMedia';
import wrapRichText from '@richTextProcessor/wrapRichText';
import isLocalMessage from '@appManagers/utils/messages/isLocalMessage';
import type {ChatFeedSink} from '@components/chat/feedActions';
import {MediaSearchContext} from '@components/appMediaPlaybackController';
import AppMediaViewerBase, {MEDIA_VIEWER_CLASSNAME} from '@components/mediaViewer/base';
import overlayAvatarVideoOnMover from '@components/mediaViewer/avatarVideo';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import showDeleteMessagesPopup from '@components/popups/deleteMessages';
import Scrollable from '@components/scrollable';
import AppSharedMediaTab from '@components/sidebarRight/tabs/sharedMediaTab';
import {ChatType, getMessageChatType, translatesMessage} from '@components/chat/chatType';
import getFwdFromName from '@appManagers/utils/messages/getFwdFromName';
import TranslatableMessage from '@components/translatableMessage';
import {MAX_FILE_SAVE_SIZE, NULL_PEER_ID} from '@appManagers/constants';
import isContentProtected from '@lib/widgetSandbox/protection';
import I18n, {_i18n, i18n, LangPackKey} from '@lib/langPack';
import wrapEmojiText from '@richTextProcessor/wrapEmojiText';
import wrapWebPageDescription from '@components/wrappers/webPageDescription';
import Button from '@components/button';
import onQuoteClick from '@helpers/dom/onQuoteClick';
import {canCopyMediaToClipboard, canCopyVideoFrameToClipboard} from '@helpers/copyMediaToClipboard';
import toHHMMSS from '@helpers/string/toHHMMSS';
import {getPeerProfilePhotoActions, isPeerCurrentPhoto, reportProfilePhoto, setMainProfilePhoto} from '@components/mediaViewer/profilePhotoActions';
import {isChatPhotoMessage} from '@appManagers/utils/messages/filterMessagesByInputFilter';
import {setButtonLoader} from '@components/putPreloader';
import copyMessageMediaWithFeedback from '@components/copyMessageMediaWithFeedback';
import {canEditMessageMediaWithEditor, getEditMediaLangKey} from '@components/chat/editMessageMedia';
import toastError from '@components/toastError';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {getMediaPosition, trackMediaPosition} from '@components/mediaPosition';
import AlbumThumbs, {AlbumThumbItem, ALBUM_THUMBS_CLASSNAME, getAlbumThumbsHeight} from '@components/mediaViewer/albumThumbs';
import apiManagerProxy from '@lib/apiManagerProxy';
import {batch, createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import Modes from '@config/modes';
import runJump from '@components/mediaViewer/jumpMessage';

const isItemIndex = (index?: number | null): index is number => typeof(index) === 'number' && index >= 0;

type AppMediaViewerTargetType = {
  element?: HTMLElement | null,
  mid: number,
  peerId: PeerId,
  message?: MyMessage,
  index?: number
};

export const onMediaCaptionClick = (caption: HTMLElement, e: MouseEvent) => {
  const a = findUpTag(e.target, 'A');
  const spoiler = findUpClassName(e.target, 'spoiler');
  const quoteDiv = findUpClassName(e.target, 'quote-like-collapsable');
  const isSpoilerVisible = caption.classList.contains(SPOILER_VISIBLE);
  if(quoteDiv && (!spoiler || isSpoilerVisible)) {
    if(onQuoteClick(e, quoteDiv)) {
      return;
    }
  }

  if(!a || a.classList.contains('timestamp')) {
    return;
  }

  if(a instanceof HTMLAnchorElement && (!spoiler || isSpoilerVisible)) {
    const onclick = a.getAttribute('onclick');
    if(!onclick || onclick.includes('showMaskedAlert')) {
      return;
    }

    cancelEvent(e);
    return () => {
      a.click();
    };
  }
};

export default class AppMediaViewer extends AppMediaViewerBase<'caption', 'delete' | 'forward' | 'copy' | 'edit', AppMediaViewerTargetType> {
  protected listLoader: SearchListLoader<AppMediaViewerTargetType>;
  protected btnMenuForward: ButtonMenuItemOptionsVerifiable;
  protected btnMenuCopy: ButtonMenuItemOptionsVerifiable;
  protected btnMenuDownload: ButtonMenuItemOptionsVerifiable;
  protected btnMenuDelete: ButtonMenuItemOptionsVerifiable;
  protected btnMenuEdit: ButtonMenuItemOptionsVerifiable;
  protected btnMenuShareAtTime: ButtonMenuItemOptionsVerifiable;
  protected btnMenuSetMainPhoto: ButtonMenuItemOptionsVerifiable;
  protected btnMenuReportPhoto: ButtonMenuItemOptionsVerifiable;
  public fromNews: boolean;
  public onOpenChat?: ChatFeedSink['openChat'];
  private deleteAsChatPhoto = false;
  private btnMenuEditText = new I18n.IntlElement({key: 'EditThisPhoto'});
  private btnMenuCopyText = new I18n.IntlElement({key: 'MediaViewer.Context.Copy'});
  private btnMenuShareAtTimeText = new I18n.IntlElement();
  private canShareAtTime = false;
  private shareAtTime = 0;
  private videoAvatarCleanup?: () => void;
  private albumThumbItems = createSignal<AlbumThumbItem[]>([]);
  private albumThumbIndex = createSignal(0);
  // the same object per thumb while its album stays, so the strip moves it instead of redrawing
  private albumThumbCache: Map<string, AlbumThumbItem> = new Map();

  get searchContext() {
    return this.listLoader.searchContext;
  }

  constructor(protected local?: boolean, sponsored?: boolean) {
    super(new SearchListLoader<AppMediaViewerTargetType>({
      processItem: (item) => {
        if(this.local) return;

        const isForDocument = this.searchContext?.inputFilter._ === 'inputMessagesFilterDocument';
        const {mid, peerId} = item;
        const media = this.getMedia(item);

        if(!media || mid === undefined || peerId === undefined) return;

        if(isForDocument && !AppMediaViewer.isMediaCompatibleForDocumentViewer(media)) {
          return;
        }

        return {element: null, mid, peerId};
      }
    }), ['edit', 'delete', 'forward', 'copy'], sponsored ? 60 : 0);

    if(import.meta.hot) this.hotArguments = () => [this.local, sponsored];

    this.buttons.copy.classList.add('media-viewer-copy-button');
    _i18n(this.buttons.copy, 'MediaViewer.Context.Copy', undefined, 'aria-label');

    this.listLoader.onEmptied = () => {
      this.close();
    };

    this.content.caption = document.createElement('div');
    this.content.caption.classList.add(MEDIA_VIEWER_CLASSNAME + '-caption', 'spoilers-container'/* , 'media-viewer-stub' */);

    let captionTimeout: number | undefined;
    const setCaptionTimeout = () => {
      if(captionTimeout) {
        clearTimeout(captionTimeout);
      }

      captionTimeout = window.setTimeout(() => {
        captionTimeout = undefined;
        this.content.caption.classList.remove('is-focused');
      }, 800);
    };
    this.content.caption.addEventListener('touchstart', () => {
      if(!mediaSizes.isMobile) return;

      this.content.caption.classList.add('is-focused');

      if(captionTimeout) {
        clearTimeout(captionTimeout);
        captionTimeout = undefined;
      }

      document.addEventListener('touchend', setCaptionTimeout, {once: true});
    });

    const captionScrollable = new Scrollable(this.content.caption);
    captionScrollable.onAdditionalScroll = setCaptionTimeout;

    const albumThumbs = document.createElement('div');
    albumThumbs.classList.add(ALBUM_THUMBS_CLASSNAME, MEDIA_VIEWER_CLASSNAME + '-appear');
    const disposeAlbumThumbs = render(() => AlbumThumbs({
      items: this.albumThumbItems[0],
      current: this.albumThumbIndex[0],
      onSelect: this.onAlbumThumbSelect
    }), albumThumbs);
    this.middlewareHelper.get().onDestroy(disposeAlbumThumbs);

    this.wholeDiv.append(albumThumbs, this.content.caption);

    const onLoadedMore = this.listLoader.onLoadedMore;
    this.listLoader.onLoadedMore = () => {
      onLoadedMore();
      const {message, index} = this.target || {};
      if(message) {
        this.setAlbumThumbs(message, index, this.listLoader.previous, this.listLoader.next, true);
      }
    };

    attachClickEvent(this.buttons.delete, this.onDeleteClick);
    attachClickEvent(this.buttons.copy, this.onCopyMediaClick);
    attachClickEvent(this.buttons.edit, this.onEditClick);

    const buttons: ButtonMenuItemOptionsVerifiable[] = [this.btnMenuEdit = {
      icon: 'brush',
      textElement: this.btnMenuEditText.element,
      onClick: this.onEditClick,
      verify: () => false
    }, this.btnMenuForward = {
      icon: 'forward',
      text: 'Forward',
      onClick: this.onForwardClick
    }, this.btnMenuShareAtTime = {
      icon: 'forward',
      textElement: this.btnMenuShareAtTimeText.element,
      onClick: this.onShareAtTimeClick,
      verify: this.verifyShareAtTime
    }, this.btnMenuCopy = {
      icon: 'copy',
      textElement: this.btnMenuCopyText.element,
      onClick: this.onCopyMediaClick,
      keepOpen: true,
      verify: () => false
    }, this.btnMenuDownload = {
      icon: 'download',
      text: 'MediaViewer.Context.Download',
      onClick: this.onDownloadClick
    }, this.btnMenuSetMainPhoto = {
      icon: 'user',
      text: 'SetAsMain',
      onClick: this.onSetMainPhotoClick,
      verify: () => false
    }, this.btnMenuReportPhoto = {
      icon: 'flag',
      text: 'ReportChat',
      onClick: this.onReportPhotoClick,
      verify: () => false
    }, this.btnMenuDelete = {
      icon: 'delete',
      className: 'danger',
      text: 'Delete',
      onClick: this.onDeleteClick
    }];

    this.setBtnMenuToggle(buttons, [this.btnMenuShareAtTime, this.btnMenuSetMainPhoto, this.btnMenuReportPhoto]);

    this.setListeners();
  }

  protected setListeners() {
    super.setListeners();
    attachClickEvent(this.buttons.forward, this.onForwardClick);
    attachClickEvent(this.author.container, this.onAuthorClick);

    const onClick = (e: MouseEvent) => {
      const callback = onMediaCaptionClick(this.content.caption, e);
      if(callback) {
        this.close().then(() => {
          this.content.caption.removeEventListener('click', onClick, {capture: true});
          callback();
        });
        return false;
      }
    };

    this.content.caption.addEventListener('click', onClick, {capture: true});
  }

  /** The media of a message in the list that is open: among the files, a rich message is there for its file */
  private getMedia(...[message, index]: Parameters<typeof getMediaFromMessageOrRich>): ReturnType<typeof getMediaFromMessageOrRich> {
    return getRichMessageFile(message as MyMessage, this.searchContext?.inputFilter._)?.document as MyDocument | undefined ||
      getMediaFromMessageOrRich(message, index);
  }

  protected getMessageByPeer(peerId: PeerId, mid: number) {
    return this.searchContext?.isScheduled ? this.managers.appMessagesManager.getScheduledMessageByPeer(peerId, mid) : this.managers.appMessagesManager.getMessageByPeer(peerId, mid);
  }

  protected lastJumpId = 0;

  protected jump(target: AppMediaViewerTargetType, fromRight: number) {
    const jumpId = ++this.lastJumpId;
    return runJump<MyMessage | undefined>({
      isLatest: () => jumpId === this.lastJumpId,
      isClosing: () => this.closing,
      getMessage: () => this.local ? target.message : this.getMessageByPeer(target.peerId, target.mid),
      open: (message) => {
        if(!message) return;
        this.openMedia({
          message,
          index: target.index,
          target: target.element,
          fromRight
        });
      }
    });
  }

  onPrevClick = (target: AppMediaViewerTargetType) => this.jump(target, -1);

  onNextClick = (target: AppMediaViewerTargetType) => this.jump(target, 1);

  onDeleteClick = async() => {
    const managers = bindManagersToSession(this.managers);
    const target = this.target;
    if(!target) {
      return;
    }

    if(this.deleteAsChatPhoto) {
      try {
        await confirmationPopup({
          titleLangKey: 'Delete',
          descriptionLangKey: 'AreYouSureDeletePhoto',
          button: {
            langKey: 'Delete',
            isDanger: true
          }
        });
      } catch{
        return;
      }

      try {
        await managers.appChatsManager.editPhoto(target.peerId.toChatId());
      } catch(err) {
        toastError(err as ApiError, 'delete chat photo error', managers);
        return;
      }

      this.target = {element: this.content.media} as any;
      this.close();
      return;
    }

    const targetMessage = target.message;
    if(!targetMessage) {
      return;
    }

    showDeleteMessagesPopup(
      target.peerId,
      [target.mid],
      this.getTargetChatType(targetMessage),
      () => {
        this.target = {element: this.content.media} as any;
        this.close();
      }
    );
  };

  onEditClick = async() => {
    const target = this.target;
    if(!target) {
      return;
    }

    const {peerId, mid} = target;
    const chat = hotReloadGuard.appImManager.chat;
    if(chat?.peerId !== peerId) {
      return;
    }

    // the editor is a fullscreen overlay: get out of its way first, which also puts the bubble back on screen for the open animation
    try {
      await this.close();
    } catch{
      return;
    }

    chat.input.initMessageMediaEditing(mid);
  };

  onForwardClick = () => {
    const target = this.target;
    if(target?.mid) {
      hotReloadGuard.showForwardPopup({
        [target.peerId]: [target.mid]
      }, () => {
        return this.close();
      });
    }
  };

  onAuthorClick = async(e: MouseEvent) => {
    const target = this.target;
    if(!target) {
      return;
    }

    let {mid, peerId, message} = target;
    if(mid && mid !== Number.MAX_SAFE_INTEGER) {
      const threadId = this.searchContext?.threadId;
      message ||= await this.getMessageByPeer(peerId, mid);
      const targetMessage = message;
      this.close(e)
      .then(async() => {
        if(mediaSizes.isMobile) {
          const tab = hotReloadGuard.appSidebarRight.getTab(AppSharedMediaTab);
          if(tab) {
            tab.close();
          }
        }

        const type = targetMessage ?
          this.getTargetChatType(targetMessage) :
          (this.searchContext?.isScheduled ? ChatType.Scheduled : ChatType.Chat);
        if(targetMessage?._ === 'message') this.onOpenChat?.(targetMessage);
        hotReloadGuard.appImManager.setInnerPeer({
          peerId: targetMessage?.peerId ?? peerId,
          lastMsgId: mid,
          threadId,
          type: type === ChatType.Chat ? undefined : type,
          fromNews: this.fromNews || undefined
        });
      });
    }
  };

  onDownloadClick = async(_: any, docId?: DocId) => {
    if(docId) {
      const doc = await this.managers.appDocsManager.getDoc(docId);
      appDownloadManager.downloadToDisc({media: doc, queueId: this.getDownloadQueueId()});
      return;
    }
    const target = this.target;
    if(!target) return;
    const {message, index} = target;
    const media = this.getMedia(message, index);
    if(!media) return;
    appDownloadManager.downloadToDisc({media, queueId: this.getDownloadQueueId()});
  };

  onCopyMediaClick = () => {
    const target = this.target;
    if(!target) return;
    const {message, index} = target;
    copyMessageMediaWithFeedback({
      message,
      media: this.getMedia(message, index),
      index,
      video: this.getShownVideo(),
      button: this.btnMenuCopy,
      cleanup: setButtonLoader(this.buttons.copy as HTMLButtonElement)
    });
  };

  private verifyShareAtTime = () => {
    const video = this.canShareAtTime && this.getShownVideo();
    if(!video) {
      return false;
    }

    this.shareAtTime = Math.floor(video.currentTime || 0);
    this.btnMenuShareAtTimeText.compareAndUpdate({
      key: 'MediaViewer.Context.ShareAtTime',
      args: [toHHMMSS(this.shareAtTime)]
    });
    return true;
  };

  onShareAtTimeClick = () => {
    const target = this.getMenuTarget();
    if(!target) return;
    this.getShownVideo()?.pause();
    hotReloadGuard.showForwardPopup({
      [target.peerId]: [target.mid]
    }, () => {
      return this.close();
    }, undefined, undefined, undefined, this.shareAtTime);
  };

  private getPhotoId({message, index}: AppMediaViewerTargetType) {
    return (this.getMedia(message, index) as MyPhoto).id;
  }

  onSetMainPhotoClick = async() => {
    const target = this.getMenuTarget();
    if(!target) return;
    if(await setMainProfilePhoto(this.managers, target.peerId, this.getPhotoId(target)) && this.target === target) {
      this.close();
    }
  };

  onReportPhotoClick = () => {
    const target = this.getMenuTarget();
    if(target) reportProfilePhoto(target.peerId, this.getPhotoId(target));
  };

  private setCaption(message: MyMessage) {
    const isSponsored = !!(message as Message.message).pFlags.sponsored;
    if(isSponsored) {
      this.author.nameEl.append(i18n('SponsoredMessageAd'));
    }

    const media = this.getMedia(message);
    const loadPromises: Promise<any>[] = [];
    const richTextOptions: Parameters<typeof wrapRichText>[1] = {
      maxMediaTimestamp: ((media as MyDocument)?.type === 'video' && (media as MyDocument).duration) || undefined,
      textColor: 'white',
      loadPromises
    };

    let hasCaption: boolean;
    let html: HTMLElement | undefined;
    if(isSponsored) {
      const sponsoredMessage = (message as Message.message).sponsoredMessage;
      if(sponsoredMessage) {
        const webPage = ((message as Message.message).media as MessageMedia.messageMediaWebPage).webpage as WebPage.webPage;
        html = document.createElement('div');
        hasCaption = true;
        const b = document.createElement('b');
        b.append(wrapEmojiText(sponsoredMessage.title));
        html.append(
          b,
          '\n',
          wrapWebPageDescription(webPage, {...richTextOptions, entities: webPage.entities}, true)
        );

        const button = Button('btn-primary media-viewer-caption-button', {noRipple: true});
        button.append(wrapEmojiText(sponsoredMessage.button_text));
        this.content.caption.append(button);
        this.content.caption.classList.add('has-button');

        attachClickEvent(button, () => {
          this.close().then(() => {
            hotReloadGuard.appImManager.onSponsoredBoxClick(message as Message.message);
          });
        });
      } else {
        hasCaption = false;
      }
    } else if(hasCaption = !!(message as Message.message).message) {
      const captioned = message as Message.message;
      if(translatesMessage(this.getTargetChatType(message), captioned)) {
        html = TranslatableMessage({
          peerId: message.peerId ?? NULL_PEER_ID,
          message: captioned,
          middleware: this.content.mover.middlewareHelper!.get(),
          richTextOptions
        });
      } else {
        html = document.createElement('span');
        html.append(wrapRichText(captioned.message, {
          ...richTextOptions,
          entities: captioned.totalEntities ?? captioned.entities
        }));
      }
      this.saveTimestamps(html, loadPromises);
    }

    if(this.content.caption.firstElementChild) {
      setInnerHTML(this.content.caption.firstElementChild, html ?? '');
    }
    this.content.caption.classList.toggle('hide', !hasCaption);
    this.wholeDiv.classList.toggle('has-media-caption', hasCaption);
  }

  private removeTimestamps() {
    this.videoTimestamps = [];
  }

  private async saveTimestamps(messageContent: HTMLElement, loadPromises: Promise<any>[]) {
    loadPromises && await Promise.all(loadPromises);
    const timestampElements = Array.from(messageContent.querySelectorAll('.timestamp[data-timestamp]'));

    this.videoTimestamps = timestampElements.map((element) => ({
      time: Number((element as HTMLElement).dataset.timestamp),
      text: this.extractTimestampText(element)
    }));
  }

  private extractTimestampText(element: Element) {
    const result: string[] = [];
    let current = element.nextSibling;
    while(current) {
      if(current instanceof HTMLElement && current.classList.contains('timestamp')) break;

      const text = current.textContent ?? '';

      const shouldBreak = text.includes('\n');
      result.push(text.split('\n')[0].trim());

      if(shouldBreak) break;
      current = current.nextSibling;
    }

    return result.filter(Boolean).join(' ');
  }

  public setSearchContext(context: MediaSearchContext) {
    this.listLoader.setSearchContext(context);

    return this;
  }

  protected getBottomChromeHeight() {
    return this.albumThumbItems[0]().length > 1 ? getAlbumThumbsHeight() : 0;
  }

  // * the scheduled chat's and the welcome messages' ids are their own, not the history's
  private getTargetChatType(message: MyMessage) {
    return getMessageChatType(message as Message.message, this.searchContext?.isScheduled);
  }

  private getTargetMessage(target: Pick<AppMediaViewerTargetType, 'peerId' | 'mid' | 'message'>) {
    if(target.message) {
      return target.message;
    }

    // * synchronous: whether the strip is there decides the media's room before the viewer opens
    return apiManagerProxy.getMessageByPeerOrScheduled(target.peerId, target.mid, this.searchContext?.isScheduled);
  }

  // an album is the messages of one grouped_id or the items of one message (paid media, Instant View); a single item's index is null or -1
  private getAlbumKey(target: Pick<AppMediaViewerTargetType, 'peerId' | 'mid' | 'message' | 'index'>) {
    const groupedId = (this.getTargetMessage(target) as Message.message)?.grouped_id;
    if(groupedId) {
      return `${target.peerId}_${groupedId}`;
    }

    if(isItemIndex(target.index)) {
      return `${target.peerId}_${target.mid}_items`;
    }
  }

  private getTargetKey(target: Pick<AppMediaViewerTargetType, 'peerId' | 'mid' | 'index'>) {
    return `${target.peerId}_${target.mid}_${isItemIndex(target.index) ? target.index : ''}`;
  }

  private setAlbumThumbs(
    message: MyMessage,
    index: number | undefined,
    previous: AppMediaViewerTargetType[],
    next: AppMediaViewerTargetType[],
    relayout?: boolean
  ) {
    const current: AppMediaViewerTargetType = {
      element: undefined,
      peerId: message.peerId ?? NULL_PEER_ID,
      mid: message.mid ?? message.id,
      message,
      index
    };
    const key = this.getAlbumKey(current);
    const run: AppMediaViewerTargetType[] = [current];
    if(key) {
      for(let i = previous.length - 1; i >= 0 && this.getAlbumKey(previous[i]) === key; --i) {
        run.unshift(previous[i]);
      }

      for(let i = 0; i < next.length && this.getAlbumKey(next[i]) === key; ++i) {
        run.push(next[i]);
      }
    }

    const cache = this.albumThumbCache;
    const items: AlbumThumbItem[] = [];
    for(const target of run) {
      const thumbKey = this.getTargetKey(target);
      let item = cache.get(thumbKey);
      if(!item) {
        const targetMessage = this.getTargetMessage(target);
        const media = targetMessage && this.getMedia(targetMessage, target.index) as MyPhoto | MyDocument;
        if(!media) {
          break;
        }

        item = {key: thumbKey, media, message: targetMessage};
      }

      items.push(item);
    }

    const heightBefore = this.getBottomChromeHeight();
    cache.clear();
    items.forEach((item) => cache.set(item.key, item));
    const currentItem = cache.get(this.getTargetKey(current));
    batch(() => {
      this.albumThumbIndex[1](currentItem ? Math.max(0, items.indexOf(currentItem)) : 0);
      this.albumThumbItems[1](items.length > 1 ? items : []);
    });

    // * on open the base class lays the viewer out right after
    if(relayout && heightBefore !== this.getBottomChromeHeight()) {
      this.applyLayoutVariables();
    }
  }

  protected applyLayoutPadding() {
    super.applyLayoutPadding();
    this.wholeDiv.style.setProperty('--media-viewer-album-height', this.getBottomChromeHeight() + 'px');
  }

  /** "3 of 15" before the date: a list given whole counts on itself; a search asks the server for the place of the item opened, and the loader counts every other from it (`getPosition`) */
  private setPositionCounter() {
    const target = this.target;
    const render = ({position, count}: {position: number, count: number}) => {
      this.setDateExtra(count > 1 ? i18n('Of', [position, count]) : undefined);
    };

    if(this.local || this.searchContext?.useSearch === false) {
      const {previous, next} = this.listLoader;
      render({position: previous.length + 1, count: previous.length + 1 + next.length});
      return;
    }

    if(!target) {
      return;
    }

    const position = this.listLoader.getPosition(target);
    if(position) {
      render(position);
      return;
    }

    this.listLoader.loadPosition(target).then((result) => {
      if(result && this.target === target) {
        render(result);
      }
    });
  }

  private onAlbumThumbSelect = (index: number) => {
    if(this.setMoverPromise || this.isOpeningFlight()) {
      return;
    }

    const key = this.albumThumbItems[0]()[index]?.key;
    const {previous, next} = this.listLoader;
    const previousIndex = previous.findIndex((target) => this.getTargetKey(target) === key);
    if(previousIndex !== -1) {
      this.listLoader.go(previousIndex - previous.length);
      return;
    }

    const nextIndex = next.findIndex((target) => this.getTargetKey(target) === key);
    if(nextIndex !== -1) {
      this.listLoader.go(nextIndex + 1);
    }
  };

  private setMessageActionVisibility(options: {
    cantForward: boolean,
    cantCopy: boolean,
    cantDownload: boolean,
    cantDelete: boolean,
    cantEdit: boolean,
    cantShareAtTime?: boolean,
    cantSetMainPhoto?: boolean,
    cantReportPhoto?: boolean,
    editLangKey?: LangPackKey,
    copyFrame?: boolean
  }) {
    if(options.editLangKey) {
      this.btnMenuEditText.compareAndUpdate({key: options.editLangKey});
      _i18n(this.buttons.edit, options.editLangKey, undefined, 'aria-label');
    }

    const copyLangKey: LangPackKey = options.copyFrame ? 'MediaViewer.Context.CopyFrame' : 'MediaViewer.Context.Copy';
    if(this.btnMenuCopyText.key !== copyLangKey) {
      this.btnMenuCopyText.compareAndUpdate({key: copyLangKey});
      _i18n(this.buttons.copy, copyLangKey, undefined, 'aria-label');
    }

    this.canShareAtTime = !(options.cantShareAtTime ?? true);

    const actions: [(HTMLElement | ButtonMenuItemOptionsVerifiable)[], boolean][] = [
      [[this.buttons.edit, this.btnMenuEdit], options.cantEdit],
      [[this.buttons.forward, this.btnMenuForward], options.cantForward],
      [[this.buttons.copy, this.btnMenuCopy], options.cantCopy],
      [[this.buttons.download, this.btnMenuDownload], options.cantDownload],
      [[this.btnMenuSetMainPhoto], options.cantSetMainPhoto ?? true],
      [[this.btnMenuReportPhoto], options.cantReportPhoto ?? true],
      [[this.buttons.delete, this.btnMenuDelete], options.cantDelete]
    ];

    actions.forEach(([buttons, hide]) => {
      buttons.forEach((button) => {
        if(button instanceof HTMLElement) {
          // with the keyboard layer the focus held by a hidden button stays in the viewer rather than dropping to the page's body
          if(hide && Modes.a11y && button.contains(button.ownerDocument.activeElement)) {
            this.wholeDiv.focus({preventScroll: true});
          }
          button.classList.toggle('hide', hide);
        } else {
          button.verify = () => !hide;
        }
      });
    });

    this.wholeDiv.classList.toggle('no-forwards', options.cantDownload);
    this.updateMoreMenu();
  }

  public openMedia({
    message,
    index,
    target,
    fromRight = 0,
    reverse = false,
    prevTargets = [],
    nextTargets = [],
    mediaTimestamp
  }: {
    message: MyMessage,
    index?: number,
    target?: HTMLElement | null,
    fromRight?: number,
    reverse?: boolean,
    prevTargets?: AppMediaViewerTargetType[],
    nextTargets?: AppMediaViewerTargetType[],
    mediaTimestamp?: number
  }) {
    if(this.setMoverPromise) return this.setMoverPromise;
    if(this.isAskedTooLate()) return Promise.resolve();

    const mid = message.mid ?? message.id;
    const peerId = message.peerId ?? NULL_PEER_ID;
    const fwdFrom = (message as Message.message).fwd_from;
    const fromId = (fwdFrom && !message.fromId ? getFwdFromName(fwdFrom) : message.fromId) ?? NULL_PEER_ID;
    const media = this.getMedia(message, index);

    const isSponsored = !!(message as Message.message).pFlags.sponsored || !message.fromId;
    const noAuthor = isSponsored;
    const isServiceMessage = message._ === 'messageService';
    const isChatPhotoEdit = isChatPhotoMessage(message) && peerId.isAnyChat();
    const isCurrentChatPhoto = isChatPhotoEdit && media?._ === 'photo' && isPeerCurrentPhoto(peerId, media.id);

    // "edit" replaces the message with the result, so it needs the composer of the very chat it lives in (onEditClick)
    const canOpenEditor = !this.local &&
      !isSponsored &&
      canEditMessageMediaWithEditor(message as Message.message) &&
      hotReloadGuard.appImManager.chat?.peerId === peerId &&
      !!hotReloadGuard.appImManager.chat.input?.messageInput;

    // conservative state first: no worker-proxy permission checks before the first animation frame; the controls reconcile when the checks settle
    this.deleteAsChatPhoto = false;
    this.setMessageActionVisibility({cantForward: true, cantCopy: true, cantDownload: true, cantDelete: true, cantEdit: true});
    const canChangeInfo = isChatPhotoEdit ?
      this.managers.appChatsManager.hasRights(peerId.toChatId(), 'change_info') :
      Promise.resolve(false);
    const permissionsPromise = Promise.all([
      this.managers.appPeersManager.noForwards(peerId),
      isServiceMessage || noAuthor ? Promise.resolve(false) : this.managers.appMessagesManager.canForward(message),
      isCurrentChatPhoto ?
        canChangeInfo :
        this.local ? Promise.resolve(false) : this.managers.appMessagesManager.canDeleteMessage(message),
      canOpenEditor ? this.managers.appMessagesManager.canEditMessage(message, 'text') : Promise.resolve(false),
      canChangeInfo
    ]);

    this.removeTimestamps();

    // before the base class sizes the media: the strip takes room under it
    this.setAlbumThumbs(
      message,
      index,
      this.isFirstOpen ? prevTargets : this.listLoader.previous,
      this.isFirstOpen ? nextTargets : this.listLoader.next
    );

    const messageMedia = (message as Message.message).media;
    const sharedAt = messageMedia?._ === 'messageMediaDocument' ? messageMedia.video_timestamp || undefined : undefined;
    const promise = super._openMedia({
      media: media as MyPhoto | MyDocument,
      timestamp: message.date,
      fromId,
      fromRight,
      target,
      reverse,
      prevTargets,
      nextTargets,
      message,
      mediaTimestamp: mediaTimestamp ?? (media?._ === 'document' ? getMediaPosition(media) : undefined) ?? sharedAt,
      setupPlayer: ({video}) => trackMediaPosition(video, media as MyDocument, this.managers, () => this.videoPlayer?.video === video),
      noAuthor
    });
    if(this.target) {
      this.target.mid = mid;
      this.target.peerId = peerId;
      this.target.message = message;
      this.target.index = index;
    }
    this.content.caption.classList.add('no-forwards');
    this.content.caption.dataset.peerId = '' + peerId;
    // after _openMedia has created the incoming mover so TranslatableMessage binds to the incoming slide's middleware
    this.setCaption(message);

    if(!noAuthor) {
      this.setPositionCounter();
    }

    void permissionsPromise.then(([noForwards, canForward, canDelete, canEdit, canChangeChatInfo]) => {
      if(this.target?.message !== message) return;
      // * the caption is copied under the same rule as the message's text in the chat
      this.content.caption.classList.toggle('no-forwards', !isSponsored && isContentProtected(message, {canForward, chatNoForwards: noForwards}));
      // * saving needs only the right to forward, forwarding also an id the server has in the history
      const cantForward = !canForward || isLocalMessage(message) || this.getTargetChatType(message) !== ChatType.Chat;
      const cantDownload = (isServiceMessage ? noForwards : !canForward && !isSponsored) || !canSaveMessageMedia(message, noForwards);
      const copyFrame = canCopyVideoFrameToClipboard(media as MyDocument);
      const cantCopy = cantDownload || !(copyFrame || canCopyMediaToClipboard(media));
      const cantDelete = !canDelete;
      this.deleteAsChatPhoto = isCurrentChatPhoto && !cantDelete;
      const photoActions = isChatPhotoEdit && (media as MyPhoto)?._ === 'photo' ? getPeerProfilePhotoActions({
        peerId,
        photoId: (media as MyPhoto).id,
        canChangeInfo: canChangeChatInfo
      }) : undefined;
      const isOwnVideo = (message as Message.message).media?._ === 'messageMediaDocument' && (media as MyDocument)?.type === 'video';
      this.setMessageActionVisibility({
        cantForward,
        cantCopy,
        cantDownload,
        cantDelete,
        cantEdit: !canEdit,
        cantShareAtTime: cantForward || !isOwnVideo,
        cantSetMainPhoto: !photoActions?.canSetMain,
        cantReportPhoto: !photoActions?.canReport,
        editLangKey: getEditMediaLangKey(message as Message.message),
        copyFrame
      });
    }).catch((error) => {
      this.log.warn('failed to resolve media viewer actions', error);
    });

    this.videoAvatarCleanup?.();
    this.videoAvatarCleanup = undefined;
    if((media as MyPhoto)?._ === 'photo' && (media as MyPhoto).video_sizes?.length) {
      const photo = media as MyPhoto;
      Promise.resolve(promise).then(() => {
        if(this.target?.message !== message || !this.content.mover) return;
        this.videoAvatarCleanup = overlayAvatarVideoOnMover(this.content.mover, photo);
      });
    }

    return promise;
  }

  public close(e?: MouseEvent) {
    this.videoAvatarCleanup?.();
    this.videoAvatarCleanup = undefined;
    return super.close(e);
  }

  public static isMediaCompatibleForDocumentViewer(media: MyPhoto | MyDocument) {
    return (media._ === 'photo' || !!media.mime_type && MEDIA_MIME_TYPES_SUPPORTED.has(media.mime_type) && media.size !== undefined && media.size <= MAX_FILE_SAVE_SIZE);
  }
}
