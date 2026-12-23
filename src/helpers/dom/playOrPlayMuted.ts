import safePlay from '@helpers/dom/safePlay';

export default function playOrPlayMuted(media: HTMLMediaElement) {
  return media.play().catch((err: Error) => {
    if(err.name === 'NotAllowedError') {
      media.muted = true;
      media.autoplay = true;
      safePlay(media);
    }
  });
}
