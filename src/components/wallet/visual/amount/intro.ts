const GEM_DELAY = 0.18;
export const INTRO_DURATION = 1.2;
const CHIP_DURATION = 2.1;
const FINISH_DURATION = 0.15;
const GEM_OMEGA = 2 * Math.PI / 0.9;
const GEM_DAMPING = 0.8;
const CHIP_OMEGA = 2 * Math.PI / 0.52;
const CHIP_DAMPING = 0.36;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smoothstep = (value: number) => value * value * (3 - 2 * value);

function gemProgress(time: number) {
  if(time >= INTRO_DURATION) return 1;
  const t = Math.max(time - GEM_DELAY, 0);
  const decay = GEM_DAMPING * GEM_OMEGA;
  const frequency = GEM_OMEGA * Math.sqrt(1 - GEM_DAMPING * GEM_DAMPING);
  return 1 - Math.exp(-decay * t) * (Math.cos(frequency * t) + (decay - 1.2) / frequency * Math.sin(frequency * t));
}

function chipSpring(time: number) {
  const omegaD = CHIP_OMEGA * Math.sqrt(1 - CHIP_DAMPING * CHIP_DAMPING);
  return Math.exp(-CHIP_DAMPING * CHIP_OMEGA * time) *
    (Math.cos(omegaD * time) + CHIP_DAMPING * CHIP_OMEGA / omegaD * Math.sin(omegaD * time));
}

export interface AmountIntroFrame {
  progress: number,
  caret: number,
  chip: number
}

export const introLift = (progress: number) => -192 * progress * (1 - progress);
export const introScale = (progress: number) => 1 + 5 * Math.pow(Math.max(0, 1 - progress), 1.25);
export const introRise = (progress: number) => 56 * (1 - progress);
export const introAlpha = (progress: number) => clamp01(progress / 0.08);

function amountAt(time: number) {
  if(time >= INTRO_DURATION) return {progress: 1, caret: 1};
  const k = clamp01((time - 0.78) / 0.2);
  return {progress: gemProgress(time), caret: smoothstep(k)};
}

export class AmountIntroClock {
  private start: number;
  private finish: {at: number, progress: number, caret: number, chip: number};
  private over: boolean;

  constructor(now: number) {
    this.start = now;
    this.over = false;
  }

  public get done() {
    return this.over;
  }

  public fastForward(now: number) {
    if(this.over || this.finish) return;
    const elapsed = now - this.start;
    this.finish = {at: now, ...amountAt(elapsed), chip: Math.min(elapsed, CHIP_DURATION)};
  }

  public stop() {
    this.over = true;
  }

  public frame(now: number): AmountIntroFrame {
    if(this.over) return null;
    const elapsed = now - this.start;
    if(this.finish) {
      const p = clamp01((now - this.finish.at) / FINISH_DURATION);
      if(p >= 1) {
        this.over = true;
        return null;
      }

      const k = smoothstep(p);
      const {progress, caret, chip} = this.finish;
      return {
        progress: progress + (1 - progress) * k,
        caret: caret + (1 - caret) * k,
        chip: chipSpring(chip + (CHIP_DURATION - chip) * k)
      };
    }

    if(elapsed >= CHIP_DURATION) {
      this.over = true;
      return null;
    }

    return {...amountAt(elapsed), chip: chipSpring(elapsed)};
  }
}
