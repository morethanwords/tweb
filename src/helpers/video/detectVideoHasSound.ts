import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';


/**
 * Best-effort; `true` when no indicator is available. Takes a `Blob`/`File` (a temporary `<video>` is disposed of)
 * or a loaded `HTMLVideoElement` (reused, the caller keeps ownership).
 */
export default async function detectVideoHasSound(source: Blob | File | HTMLVideoElement): Promise<boolean> {
  if(source instanceof HTMLVideoElement) {
    return probeVideoElementHasSound(source);
  }

  const url = URL.createObjectURL(source);
  const video = document.createElement('video');
  video.src = url;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        video.removeEventListener('loadedmetadata', onLoaded);
        video.removeEventListener('error', onError);
      };
      const onLoaded = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); reject(new Error('Failed to load video for sound detection')); };
      video.addEventListener('loadedmetadata', onLoaded);
      video.addEventListener('error', onError);
    });

    return await probeVideoElementHasSound(video);
  } finally {
    clearMediaElementSource(video);
    URL.revokeObjectURL(url);
  }
}

async function probeVideoElementHasSound(video: HTMLVideoElement): Promise<boolean> {
  const audioTracks = (video as any).audioTracks;
  if(audioTracks && typeof audioTracks.length === 'number') {
    return audioTracks.length > 0;
  }
  if(typeof (video as any).mozHasAudio === 'boolean') {
    return (video as any).mozHasAudio;
  }

  // Chromium/WebKit path: needs playback to start so the byte counter advances.
  if('webkitAudioDecodedByteCount' in video) {
    const wasPaused = video.paused;
    const previousMuted = video.muted;
    video.muted = true;
    try {
      await video.play().catch(() => {});

      await new Promise<void>((resolve) => {
        const onTimeUpdate = () => {
          video.removeEventListener('timeupdate', onTimeUpdate);
          resolve();
        };
        video.addEventListener('timeupdate', onTimeUpdate);
        setTimeout(() => {
          video.removeEventListener('timeupdate', onTimeUpdate);
          resolve();
        }, 400);
      });
    } finally {
      if(wasPaused) video.pause();
      video.muted = previousMuted;
    }

    const decoded = (video as any).webkitAudioDecodedByteCount;
    if(typeof decoded === 'number') return decoded > 0;
  }

  return true;
}
