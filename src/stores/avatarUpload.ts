import {createRoot, createSignal} from 'solid-js';
import type {CancellablePromise} from '@helpers/cancellablePromise';
import type {InputFile} from '@layer';

export type AvatarUploadEntry = {
  promise: CancellablePromise<any>;
};

const [map, setMap] = createRoot(() => createSignal<Map<PeerId, AvatarUploadEntry>>(new Map()));

export const avatarUploads = map;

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
  progressSource.cancel = () => {
    fileCancel?.();
    videoCancel?.();
  };

  setEntry(peerId, {promise: progressSource});

  Promise.all([promises.file, promises.video].filter(Boolean))
  .catch(() => {})
  .finally(() => setEntry(peerId, null));
}
