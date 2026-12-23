/**
 * Levels are linear 0..1 (RFC 6464 for remote sources, RMS of the microphone for us). Threshold and hold follow the native
 * apps: tgcalls reports its level doubled, so 0.05 here; tdesktop keeps a sound status for 1.5 s.
 */
export const SPEAKING_LEVEL_THRESHOLD = 0.05;
export const SPEAKING_HOLD_MS = 1500;
export const SPEAKING_POLL_INTERVAL_MS = 150;

export default class SpeakingDetector<Key> {
  private lastSpokeAt = new Map<Key, number>();
  private interval: number | undefined;

  constructor(private options: {
    sample: () => Iterable<readonly [Key, number]>,
    onChange: (key: Key, speaking: boolean) => void,
    threshold?: number,
    holdMs?: number,
    intervalMs?: number,
    now?: () => number
  }) {}

  public get isRunning() {
    return this.interval !== undefined;
  }

  public start() {
    if(this.interval !== undefined) {
      return;
    }

    this.interval = window.setInterval(() => this.tick(), this.options.intervalMs ?? SPEAKING_POLL_INTERVAL_MS);
  }

  public stop() {
    if(this.interval !== undefined) {
      clearInterval(this.interval);
      this.interval = undefined;
    }

    const speaking = [...this.lastSpokeAt.keys()];
    this.lastSpokeAt.clear();
    speaking.forEach((key) => this.options.onChange(key, false));
  }

  public isSpeaking(key: Key) {
    return this.lastSpokeAt.has(key);
  }

  public reset(key: Key) {
    if(this.lastSpokeAt.delete(key)) {
      this.options.onChange(key, false);
    }
  }

  public tick() {
    const now = this.options.now?.() ?? performance.now();
    const threshold = this.options.threshold ?? SPEAKING_LEVEL_THRESHOLD;
    const holdMs = this.options.holdMs ?? SPEAKING_HOLD_MS;

    let samples: Iterable<readonly [Key, number]>;
    try {
      samples = this.options.sample();
    } catch(err) {
      // A sampler can fail during transport teardown. Let existing speaking holds expire even when that tick has no samples.
      samples = [];
    }

    for(const [key, level] of samples) {
      if(!(level > threshold)) {
        continue;
      }

      const wasSpeaking = this.lastSpokeAt.has(key);
      this.lastSpokeAt.set(key, now);
      if(!wasSpeaking) {
        this.options.onChange(key, true);
      }
    }

    const expired: Key[] = [];
    this.lastSpokeAt.forEach((spokeAt, key) => {
      if(now - spokeAt > holdMs) {
        expired.push(key);
      }
    });

    expired.forEach((key) => {
      this.lastSpokeAt.delete(key);
      this.options.onChange(key, false);
    });
  }
}
