import {Photo} from '@layer';
import appDownloadManager from '@lib/appDownloadManager';
import chooseProfileVideoSize from '@appManagers/utils/photos/chooseProfileVideoSize';
import createLoopingMutedVideo from '@helpers/dom/createLoopingMutedVideo';
import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';

export default function overlayAvatarVideoOnMover(mover: HTMLElement, photo: Photo.photo): () => void {
  let video: HTMLVideoElement | undefined;
  let cancelled = false;

  const videoSize = chooseProfileVideoSize(photo, 'full');
  if(videoSize) {
    Promise.resolve(appDownloadManager.downloadMediaURL({media: photo, thumb: videoSize})).then((url) => {
      if(cancelled || !url || !mover.isConnected) return;
      const container = (mover.querySelector('.media-viewer-aspecter') as HTMLElement) || mover;
      video = createLoopingMutedVideo(
        url,
        'media-viewer-avatar-video',
        videoSize.video_start_ts,
        mover.middlewareHelper.get()
      );
      container.append(video);
    });
  }

  return () => {
    cancelled = true;
    if(video) {
      clearMediaElementSource(video);
      video.remove();
      video = undefined;
    }
  };
}
