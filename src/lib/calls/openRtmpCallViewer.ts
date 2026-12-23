import {AppMediaViewerRtmp} from '@components/mediaViewer/rtmp';
import {logger} from '@lib/logger';
import rtmpCallsController from '@lib/calls/rtmpCallsController';

const log = logger('RTMP-VIEWER');

export default async function openRtmpCallViewer(peerId: PeerId): Promise<void> {
  const joinedCall = rtmpCallsController.currentCall;
  if(!joinedCall) throw new Error('Cannot open RTMP viewer without an accepted call');

  const activeViewer = AppMediaViewerRtmp.activeInstance;
  if(activeViewer) {
    if(activeViewer.isAttachedToCall(joinedCall)) return;
    await activeViewer.closeWithoutLeaving();
    if(rtmpCallsController.currentCall !== joinedCall) {
      throw new Error('RTMP call changed while replacing its viewer');
    }
  }

  let viewer: AppMediaViewerRtmp | undefined;
  try {
    const shareUrl = await AppMediaViewerRtmp.getShareUrl(peerId.toChatId(), joinedCall.managers);
    viewer = new AppMediaViewerRtmp(shareUrl);
    await viewer.openMedia({
      peerId,
      isAdmin: joinedCall.admin
    });
  } catch(err) {
    // Compensate inside the global call-transition reservation, for this instance only: a newer call must survive.
    try {
      await rtmpCallsController.leaveCall(false, joinedCall);
    } catch(leaveError) {
      log.error('leave after RTMP viewer open failure failed', leaveError);
    }
    if(viewer) {
      try {
        // close() would leave whichever RTMP call is current, possibly a newer one.
        await viewer.closeWithoutLeaving();
      } catch(closeError) {
        log.error('RTMP viewer cleanup after open failure failed', closeError);
      }
    }
    throw err;
  }
}
