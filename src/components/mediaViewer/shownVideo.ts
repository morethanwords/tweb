/** The player's `<video>` only while it stands in the current mover (paging installs the next mover before the outgoing player is cleaned up), else the mover's own */
export default function getShownVideo(mover: HTMLElement | undefined, playerVideo: HTMLVideoElement | undefined) {
  if(playerVideo && mover?.contains(playerVideo)) {
    return playerVideo;
  }

  return mover?.querySelector('video') ?? undefined;
}
