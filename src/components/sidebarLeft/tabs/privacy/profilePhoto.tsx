import privacyTab from './privacyTab';
import PrivacySection from '@components/privacySection';
import {i18n, LangPackKey} from '@lib/langPack';
import {SliderSuperTabEventable} from '@components/sliderTab';
import Section from '@components/section';
import RowTsx from '@components/rowTsx';
import {pickAvatarAndUpload} from '@components/avatarEdit';
import toastError from '@components/toastError';
import {getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import confirmationPopup from '@components/confirmationPopup';
import rootScope from '@lib/rootScope';
import {avatarNew, wrapPhotoToAvatar} from '@components/avatarNew';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import {UserFull, Photo} from '@layer';
import ProgressivePreloader from '@components/preloader';
import type {CancellablePromise} from '@helpers/cancellablePromise';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';

const caption: LangPackKey = 'PrivacySettingsController.ProfilePhoto.CustomHelp';

function buildFallbackSection(tab: SliderSuperTabEventable) {
  let avatarMiddleware: MiddlewareHelper;
  let uploadPreloader: ProgressivePreloader;
  let uploadProgress: CancellablePromise<any>;
  let fallbackTitle: HTMLDivElement;
  let removeMedia: HTMLDivElement;
  let removeRow!: HTMLElement;

  const renderRemoveAvatar = (fallback: Photo.photo | undefined) => {
    avatarMiddleware?.destroy();
    removeMedia.replaceChildren();
    if(!fallback) return;

    avatarMiddleware = getMiddleware();
    const avatar = avatarNew({
      middleware: avatarMiddleware.get(),
      size: 36,
      isDialog: false
    });
    removeMedia.appendChild(avatar.node);

    // the fallback photo is a standalone Photo: download it by its own location (wrapPhoto); a synthetic userProfilePhoto builds an inputPeerPhotoFileLocation the server cannot resolve (FILE_ID_INVALID)
    // the static cover (video_sizes stripped): a 36px control does not need the ~2MB animation
    wrapPhotoToAvatar(avatar, {...fallback, video_sizes: undefined}, 36);
  };

  const refreshFallback = async() => {
    if(uploadProgress) return;

    const userFull = await tab.managers.appProfileManager.getProfile(rootScope.myId.toUserId());
    const fallback = (userFull as UserFull.userFull)?.fallback_photo as Photo.photo | undefined;
    if(uploadProgress) return;

    const hasFallback = !!fallback;

    removeRow.classList.toggle('hide', !hasFallback);
    fallbackTitle.replaceChildren(i18n(hasFallback ?
      'PrivacySettingsController.UpdatePublicPhoto' :
      'PrivacySettingsController.SetPublicPhoto'));

    renderRemoveAvatar(hasFallback ? fallback : undefined);
  };

  const endUploadProgress = () => {
    uploadProgress = undefined;
    removeRow.classList.remove('is-uploading');
    uploadPreloader?.detach();
    refreshFallback();
  };

  const showUploadProgress = (progress: CancellablePromise<any>) => {
    uploadProgress = progress;

    removeRow.classList.remove('hide');
    removeRow.classList.add('is-uploading');

    uploadPreloader ??= new ProgressivePreloader({isUpload: true, cancelable: false});
    uploadPreloader.attach(removeMedia, true, progress);

    progress.catch(() => {
      if(uploadProgress === progress) endUploadProgress();
    });
  };

  const onSetFallbackClick = () => {
    let progress: CancellablePromise<any>;
    const session = getAccountSession();
    const endOwnProgress = () => {
      if(uploadProgress === progress) endUploadProgress();
    };

    pickAvatarAndUpload({
      managers: tab.managers,
      mode: 'fallback',
      onUploadStart: (_progress) => {
        progress = _progress;
        showUploadProgress(progress);
      },
      onUploaded: endOwnProgress,
      onUploadFailed: (err) => {
        if(uploadProgress !== progress || err?.type === 'MIDDLEWARE' || isSessionLeaving(session)) return;
        endOwnProgress();
        toastError(err, 'public photo upload failed');
      }
    });
  };

  const onRemoveFallbackClick = async() => {
    try {
      await confirmationPopup({
        titleLangKey: 'PrivacySettingsController.RemovePublicPhotoConfirmTitle',
        descriptionLangKey: 'PrivacySettingsController.RemovePublicPhotoConfirmDescription',
        button: {langKey: 'Remove', isDanger: true}
      });
    } catch{ return; }

    await tab.managers.appProfileManager.clearFallbackProfilePhoto();
    refreshFallback();
  };

  const onRemoveRowClick = () => {
    if(uploadProgress) {
      uploadProgress.cancel();
      return;
    }

    onRemoveFallbackClick();
  };

  const middleware = tab.middlewareHelper.get();
  const section = wrapSolidComponent(() => (
    <Section
      name="PrivacySettingsController.PublicPhoto"
      caption="PrivacySettingsController.PublicPhoto.Help"
    >
      <RowTsx clickable={onSetFallbackClick}>
        <RowTsx.Icon icon="cameraadd" />
        <RowTsx.Title ref={fallbackTitle}>
          {i18n('PrivacySettingsController.SetPublicPhoto')}
        </RowTsx.Title>
      </RowTsx>
      <RowTsx
        ref={(element) => removeRow = element}
        clickable={onRemoveRowClick}
        class="danger privacy-public-photo-remove"
      >
        <RowTsx.Title>{i18n('PrivacySettingsController.RemovePublicPhoto')}</RowTsx.Title>
        <RowTsx.Media ref={removeMedia} size="medium" />
      </RowTsx>
    </Section>
  ), middleware);

  tab.scrollable.append(section);

  refreshFallback();
  tab.listenerSetter.add(rootScope)('user_full_update', (userId) => {
    if(userId === rootScope.myId.toUserId()) refreshFallback();
  });
}

export default privacyTab('privacy-profile-photo', (tab) => {
  new PrivacySection({
    tab,
    title: 'PrivacyProfilePhotoTitle',
    inputKey: 'inputPrivacyKeyProfilePhoto',
    captions: [caption, caption, caption],
    exceptionTexts: ['PrivacySettingsController.NeverShare', 'PrivacySettingsController.AlwaysShare'],
    appendTo: tab.scrollable,
    managers: tab.managers
  });

  buildFallbackSection(tab);
});
