import updateSenderParameters, {preferScreencastResolution} from '@lib/calls/helpers/updateSenderParameters';

// The layer count is baked into the SDP offer (sdp/utils.ts addSimulcast), so it is per connection; per-layer values go through
// setParameters (N `SIM` members give N encodings, lowest resolution first) and need no renegotiation.

export type VideoSendContent = 'camera' | 'screencast';

// tgcalls starts at 720, every layer active, until the SFU asks otherwise.
export const DEFAULT_SENDER_VIDEO_CONSTRAINT = 720;
// The two-second downgrade delay follows tgcalls' delayed task.
export const SENDER_VIDEO_CONSTRAINT_DOWNGRADE_DELAY_MS = 2000;

type VideoLayer = {
  maxBitrate: number,
  scaleResolutionDownBy?: number,
  minConstraint?: number
};

// tgcalls adjustVideoSendParams; its min_bitrate_bps has no web counterpart.
const VIDEO_LAYERS: Record<VideoSendContent, {[layers: number]: VideoLayer[]}> = {
  camera: {
    3: [
      {maxBitrate: 60000, scaleResolutionDownBy: 4, minConstraint: 180},
      {maxBitrate: 110000, scaleResolutionDownBy: 2, minConstraint: 360},
      {maxBitrate: 900000, scaleResolutionDownBy: 1, minConstraint: 720}
    ],
    1: [{maxBitrate: 1800000}]
  },
  screencast: {
    2: [
      {maxBitrate: 100000, scaleResolutionDownBy: 2},
      {maxBitrate: 1000000, scaleResolutionDownBy: 1}
    ],
    1: [{maxBitrate: 1800000}]
  }
};

/** A conference sends one layer: every frame of every layer would be encrypted separately. */
export function getVideoSimulcastLayerCount(content: VideoSendContent, isConference: boolean): number {
  if(isConference) return 1;
  return content === 'screencast' ? 2 : 3;
}

export function configureVideoSendEncodings(
  encodings: RTCRtpEncodingParameters[],
  content: VideoSendContent,
  constraint: number
): boolean {
  const layers = VIDEO_LAYERS[content][encodings?.length];
  if(!layers) {
    return false;
  }

  let changed = false;
  layers.forEach((layer, index) => {
    const encoding = encodings[index];
    const active = layer.minConstraint === undefined || constraint >= layer.minConstraint;
    if(encoding.active !== active) {
      encoding.active = active;
      changed = true;
    }

    if(encoding.maxBitrate !== layer.maxBitrate) {
      encoding.maxBitrate = layer.maxBitrate;
      changed = true;
    }

    if(layer.scaleResolutionDownBy !== undefined && encoding.scaleResolutionDownBy !== layer.scaleResolutionDownBy) {
      encoding.scaleResolutionDownBy = layer.scaleResolutionDownBy;
      changed = true;
    }
  });

  return changed;
}

/** Must not overlap another setParameters on the same sender: callers serialize. */
export function applyVideoSendParameters(
  sender: RTCRtpSender,
  content: VideoSendContent,
  constraint: number
): Promise<boolean> {
  return updateSenderParameters(sender, (parameters) => {
    if(!parameters.encodings?.length) {
      return false;
    }

    const changed = configureVideoSendEncodings(parameters.encodings, content, constraint);
    return (content === 'screencast' && preferScreencastResolution(parameters)) || changed;
  });
}

/** tgcalls' hysteresis: a lower height applies only if no other request replaced it within the delay, so a briefly shrunk tile does not stop and restart the top layer. */
export class SenderVideoConstraint {
  public value = DEFAULT_SENDER_VIDEO_CONSTRAINT;
  private pendingTimer: number | undefined;

  constructor(
    private onChange: (value: number) => void,
    private downgradeDelayMs = SENDER_VIDEO_CONSTRAINT_DOWNGRADE_DELAY_MS
  ) {}

  public request(height: number) {
    if(!Number.isFinite(height) || height < 0) {
      return;
    }

    if(height === this.value) {
      // tgcalls leaves the pending downgrade armed here. Cancel it so it cannot override the latest SFU request.
      this.cancelPending();
      return;
    }

    if(height < this.value) {
      this.cancelPending();
      this.pendingTimer = window.setTimeout(() => {
        this.pendingTimer = undefined;
        this.set(height);
      }, this.downgradeDelayMs);
      return;
    }

    this.cancelPending();
    this.set(height);
  }

  public dispose() {
    this.cancelPending();
  }

  private set(height: number) {
    if(this.value === height) return;
    this.value = height;
    this.onChange(height);
  }

  private cancelPending() {
    if(this.pendingTimer !== undefined) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = undefined;
    }
  }
}
