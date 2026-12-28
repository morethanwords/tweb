import {createRoot, createSignal} from 'solid-js';
import type {CancellablePromise} from '@helpers/cancellablePromise';
import type {InputFile} from '@layer';
import type {AvatarEditPayload} from '@components/avatarEdit';
import rootScope from '@lib/rootScope';

export type AvatarUploadEntry = {
  promise: CancellablePromise<any>;
  /** Of both files: `promise` loses its own as soon as it is done, while the other may still be on its way */
  cancel: () => void;
};

const [map, setMap] = createRoot(() => createSignal<Map<PeerId, AvatarUploadEntry>>(new Map()));

export const avatarUploads = map;

/** Taken back: by the user, or by another avatar chosen after it */
export const isAvatarUploadCanceled = (err: ApiError | undefined) => err?.type === 'UPLOAD_CANCELED' || err?.type === 'DOWNLOAD_CANCELED';

export function getAvatarUpload(peerId: PeerId) {
  return map().get(peerId);
}

function setEntry(peerId: PeerId, entry: AvatarUploadEntry | null) {
  setMap((prev) => {
    const next = new Map(prev);
    if(entry) next.set(peerId, entry);
    else next.delete(peerId);
    return next;
  });
}

export function trackAvatarUpload(peerId: PeerId, promises: {
  file?: CancellablePromise<InputFile>,
  video?: CancellablePromise<InputFile>
}) {
  const progressSource = promises.video || promises.file;
  if(!progressSource) return;

  // capture the original cancels before overriding: progressSource is one of them, reading it after would recurse
  const fileCancel = promises.file?.cancel?.bind(promises.file);
  const videoCancel = promises.video?.cancel?.bind(promises.video);
  const cancel = progressSource.cancel = () => {
    fileCancel?.();
    videoCancel?.();
  };

  // a photo saved after a video still being rendered or uploaded would be replaced by it
  getAvatarUpload(peerId)?.cancel();
  const entry: AvatarUploadEntry = {promise: progressSource, cancel};
  setEntry(peerId, entry);
  const forget = () => {
    rootScope.removeEventListener('account_switched', forget);
    if(getAvatarUpload(peerId) === entry) setEntry(peerId, null);
  };
  // * the upload goes on in its account, but its cancel button is not another account's to press
  rootScope.addEventListener('account_switched', forget);

  Promise.all([promises.file, promises.video].filter(Boolean))
  .catch(() => {})
  .finally(forget);
}

/** Uploads what was chosen, shown on the peer's avatar meanwhile */
export async function uploadAvatarOf(peerId: PeerId, payload: AvatarEditPayload) {
  const filePromise = payload.file();
  const videoPromise = payload.video?.();
  trackAvatarUpload(peerId, {file: filePromise, video: videoPromise});
  const [file, video] = await Promise.all([filePromise, videoPromise]);
  return {file, video, videoStartTs: payload.videoStartTs};
}
