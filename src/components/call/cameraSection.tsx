import {createEffect, createMemo, createSignal, on, onCleanup, onMount, Show} from 'solid-js';
import Section from '@components/section';
import {i18n} from '@lib/langPack';
import acquireStream, {StreamAcquisition} from '@lib/calls/helpers/acquireStream';
import shouldMirrorVideoTrack from '@lib/calls/helpers/shouldMirrorVideoTrack';
import classNames from '@helpers/string/classNames';
import {CallDeviceRow, CallDeviceSettings} from '@components/call/callDeviceSettings';

export default function CallCameraSection(props: {settings: CallDeviceSettings}) {
  const [previewStream, setPreviewStream] = createSignal<MediaStream | undefined>(undefined);
  const [previewError, setPreviewError] = createSignal(false);

  // * a signal: the <video> is made anew when the preview comes back after an error, and the stream goes to that one
  const [videoEl, setVideoEl] = createSignal<HTMLVideoElement>();

  // dispose() stops the stream even if getUserMedia resolves after the popup closes or the camera switches (it cannot be cancelled: the camera light would stay on). See acquireStream
  let acquisition: StreamAcquisition | undefined;

  const stopPreview = () => {
    acquisition?.dispose();
    acquisition = undefined;
    setPreviewStream(undefined);
  };

  // (Re)acquire the camera preview using the persisted choice. We avoid
  // explicit constraints on the "Default" path so the browser picks the
  // OS-preferred camera with the user's existing permission, instead of
  // failing with NotFoundError on a freshly removed device. Stale-id
  // recovery lives inside `getStream`.
  const startPreview = async() => {
    stopPreview();
    const id = props.settings.deviceId('camera');
    const current = acquisition = acquireStream({
      video: id ? {deviceId: {exact: id}} : true
    });
    try {
      const stream = await current.promise;
      if(!stream) return;
      setPreviewStream(stream);
      setPreviewError(false);
    } catch(err) {
      console.error('camera preview failed', err);
      setPreviewError(true);
    }
  };

  onMount(() => {
    startPreview();
    onCleanup(() => {
      stopPreview();
    });
  });

  createEffect(on(() => props.settings.deviceId('camera'), () => {
    startPreview();
  }, {defer: true}));

  createEffect(() => {
    const stream = previewStream();
    const video = videoEl();
    if(video) {
      video.srcObject = stream || null;
    }
  });

  const isMirrored = createMemo(() => {
    const track = previewStream()?.getVideoTracks()[0];
    return shouldMirrorVideoTrack(track);
  });

  return (
    <Section name="CallSettings.CameraSection">
      <CallDeviceRow
        settings={props.settings}
        kind="camera"
      />
      <Show
        when={!previewError()}
        fallback={
          <div
            class="speakers-and-camera-preview-error"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {i18n('CallSettings.CameraUnavailable')}
          </div>
        }
      >
        <div class="speakers-and-camera-preview">
          <video
            ref={setVideoEl}
            class={classNames('speakers-and-camera-preview-video', isMirrored() && 'call-video-mirror')}
            autoplay
            playsinline
            muted
          />
        </div>
      </Show>
    </Section>
  );
}
