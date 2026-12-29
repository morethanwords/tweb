import {attachClickEvent} from '@helpers/dom/clickEvent';
import AvatarListLoader from '@helpers/avatarListLoader';
import {Photo} from '@layer';
import appDownloadManager from '@lib/appDownloadManager';
import rootScope from '@lib/rootScope';
import AppMediaViewerBase from '@components/mediaViewer/base';
import confirmationPopup from '@components/confirmationPopup';
import toastError from '@components/toastError';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import overlayAvatarVideoOnMover from '@components/mediaViewer/avatarVideo';
import {i18n} from '@lib/langPack';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getPeerProfilePhotoActions, isPeerCurrentPhoto, reportProfilePhoto, setMainProfilePhoto} from '@components/mediaViewer/profilePhotoActions';
import noop from '@helpers/noop';

type AppMediaViewerAvatarTargetType = {element?: HTMLElement | null, photoId: Photo.photo['id'], photo?: Photo.photo};
export default class AppMediaViewerAvatar extends AppMediaViewerBase<'', 'delete', AppMediaViewerAvatarTargetType> {
  public peerId: PeerId;
  protected btnMenuDelete: ButtonMenuItemOptionsVerifiable;
  private canDeletePromise: Promise<boolean>;
  private canDeletePhoto = false;
  private videoAvatarCleanup?: () => void;
  private fallbackPhotoId?: Photo.photo['id'];
  private photoActions: ReturnType<typeof getPeerProfilePhotoActions>;

  constructor(peerId: PeerId, fallbackPhotoId?: Photo.photo['id']) {
    super(new AvatarListLoader({peerId, managers: rootScope.managers, fallbackPhotoId}), ['delete']);

    this.peerId = peerId;
    this.fallbackPhotoId = fallbackPhotoId;
    if(import.meta.hot) this.hotArguments = () => [peerId, fallbackPhotoId];

    const baseOnLoadedMore = this.listLoader.onLoadedMore;
    this.listLoader.onLoadedMore = () => {
      baseOnLoadedMore?.();
      this.applyDateExtra();
    };

    this.buttons.delete.classList.add('hide');
    attachClickEvent(this.buttons.delete, this.onDeleteClick);

    const btnMenuSetMain: ButtonMenuItemOptionsVerifiable = {
      icon: 'user',
      text: 'SetAsMain',
      onClick: this.onSetMainClick,
      verify: () => !!this.photoActions?.canSetMain
    };
    const btnMenuReport: ButtonMenuItemOptionsVerifiable = {
      icon: 'flag',
      text: 'ReportChat',
      onClick: this.onReportClick,
      verify: () => !!this.photoActions?.canReport
    };

    this.setBtnMenuToggle([{
      icon: 'download',
      text: 'MediaViewer.Context.Download',
      onClick: this.onDownloadClick
    }, btnMenuSetMain, btnMenuReport, this.btnMenuDelete = {
      icon: 'delete',
      className: 'danger',
      text: 'Delete',
      onClick: this.onDeleteClick,
      verify: () => this.canDeletePhoto
    }], [btnMenuSetMain, btnMenuReport]);

    this.setListeners();
  }

  private getCanDelete() {
    return this.canDeletePromise ??= this.computeCanDelete();
  }

  private async computeCanDelete(): Promise<boolean> {
    if(this.peerId === rootScope.myId) return true;
    if(this.peerId.isAnyChat()) {
      return this.managers.appChatsManager.hasRights(this.peerId.toChatId(), 'change_info');
    }

    const user = await this.managers.appUsersManager.getUser(this.peerId.toUserId());
    return !!(user?.pFlags?.bot && user.pFlags.bot_can_edit);
  }

  onPrevClick = (target: AppMediaViewerAvatarTargetType) => {
    this.openMedia({
      photoId: target.photoId,
      target: target.element,
      fromRight: -1
    });
  };

  onNextClick = (target: AppMediaViewerAvatarTargetType) => {
    this.openMedia({
      photoId: target.photoId,
      target: target.element,
      fromRight: 1
    });
  };

  onDownloadClick = () => {
    const photo = this.target?.photo;
    if(!photo) return;
    appDownloadManager.downloadToDisc({
      media: photo,
      queueId: this.getDownloadQueueId()
    });
  };

  onDeleteClick = async() => {
    const managers = bindManagersToSession(this.managers);
    const target = this.target;
    if(!target) return;
    const peerId = this.peerId;
    const photoId = target.photoId;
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

    if(peerId === rootScope.myId) {
      // as in tdlib: photos.deletePhotos does not remove the public photo. The request names no photo: one set since is not to go for it
      const isPublic = photoId === this.fallbackPhotoId &&
        (await managers.appProfileManager.getProfile(peerId.toUserId(), true)).fallback_photo?.id === photoId;
      if(isPublic) await managers.appProfileManager.clearFallbackProfilePhoto();
      else await managers.appProfileManager.deletePhotos([photoId as string]);
    } else if(peerId.isUser()) {
      await managers.appProfileManager.clearBotProfilePhoto(peerId.toUserId());
    } else {
      await managers.appChatsManager.editPhoto(peerId.toChatId());
    }

    this.target = {element: this.content.media} as any;
    this.close();
  };

  onSetMainClick = async() => {
    const target = this.getMenuTarget();
    if(!target) return;
    if(await setMainProfilePhoto(this.managers, this.peerId, target.photoId) && this.target === target) {
      this.close();
    }
  };

  onReportClick = () => {
    const target = this.getMenuTarget();
    if(target) reportProfilePhoto(this.peerId, target.photoId);
  };

  public async openMedia({
    photoId,
    photo: cachedPhoto,
    target,
    fromRight = 0,
    prevTargets,
    nextTargets
  }: {
    photoId: Photo.photo['id'],
    photo?: Photo.photo,
    target?: HTMLElement | null,
    fromRight?: number,
    prevTargets?: AppMediaViewerAvatarTargetType[],
    nextTargets?: AppMediaViewerAvatarTargetType[]
  }) {
    if(this.setMoverPromise) return this.setMoverPromise;

    // held from its start till its move does, or a step asked meanwhile pages the list from under Delete / Set as Main; let go of for the move itself, which the base refuses while held
    const fetching = Promise.all([
      cachedPhoto || this.managers.appPhotosManager.getPhoto(photoId),
      this.getCanDelete()
    ]);
    const release = this.holdWhile(fetching);
    let photo: Photo.photo, canDelete: boolean;
    try {
      [photo, canDelete] = await fetching;
    } finally {
      release();
    }

    if(this.isAskedTooLate()) return;
    // * only one's own earlier photos are deleted by id: for anyone else it takes off the current one, whichever is open
    this.canDeletePhoto = canDelete && (this.peerId === rootScope.myId || isPeerCurrentPhoto(this.peerId, photo.id));
    this.buttons.delete.classList.toggle('hide', !this.canDeletePhoto);
    this.photoActions = getPeerProfilePhotoActions({
      peerId: this.peerId,
      photoId: photo.id,
      canChangeInfo: canDelete,
      fallbackPhotoId: this.fallbackPhotoId
    });
    this.updateMoreMenu();

    const ret = super._openMedia({
      media: photo,
      timestamp: photo.date,
      fromId: this.peerId,
      fromRight,
      // the carousel lazy-loads its avatar nodes: one with no <img>/<canvas> would leave the incoming slide blank, so fall back to the container
      target: target?.querySelector('img, canvas, video') ? target : undefined,
      reverse: false,
      prevTargets,
      nextTargets
    });
    // * the base sets its move's own hold only once it has waited a while (the slide's thumbnail): held till then too
    if(!this.setMoverPromise) {
      const settled = Promise.resolve(ret);
      const releaseMove = this.holdWhile(settled);
      settled.then(releaseMove, releaseMove);
    }

    if(this.target) {
      this.target.photoId = photo.id;
      this.target.photo = photo;
    }

    this.videoAvatarCleanup?.();
    this.videoAvatarCleanup = undefined;
    if((photo as Photo.photo).video_sizes?.length) {
      Promise.resolve(ret).then(() => {
        if(this.target?.photoId !== photo.id || !this.content.mover) return;
        this.videoAvatarCleanup = overlayAvatarVideoOnMover(this.content.mover, photo as Photo.photo);
      });
    }

    return ret;
  }

  /** Holds the viewer as a move does (`setMoverPromise`) while `promise` is on its way; what it returns lets go, unless something else took the hold since */
  private holdWhile(promise: Promise<unknown>) {
    const hold = this.setMoverPromise = promise.then(noop, noop);
    return () => {
      if(this.setMoverPromise === hold) this.setMoverPromise = null;
    };
  }

  protected setAuthorInfo(fromId: PeerId | string, timestamp: number) {
    return super.setAuthorInfo(fromId, timestamp).then(() => {
      this.applyDateExtra();
    });
  }

  private applyDateExtra() {
    this.setDateExtra(this.getDateExtraContent());
  }

  private getDateExtraContent(): HTMLElement | undefined {
    const photoId = this.target?.photoId;

    if(this.fallbackPhotoId && photoId && photoId === this.fallbackPhotoId) {
      return i18n('MediaViewer.ProfilePublicPhoto');
    }

    const index = this.listLoader.index; // 0-based; -1 until the count is known
    const count = this.listLoader.count;
    if(count !== undefined && index >= 0) {
      // the fallback takes one slot in count but is shown as a label
      const total = this.fallbackPhotoId ? count - 1 : count;
      if(total > 1) return i18n('Of', [index + 1, total]);
    }

    return undefined;
  }

  public close(e?: MouseEvent) {
    this.videoAvatarCleanup?.();
    this.videoAvatarCleanup = undefined;
    return super.close(e);
  }
}
