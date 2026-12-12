import {createRoot, createSignal, JSX} from 'solid-js';
import classNames from '@helpers/string/classNames';

export interface ProgressRingProps {
  size: number;
  strokeWidth?: number;
  stroke?: string;
  strokeOpacity?: number;
  progress: number;
  class?: string;
  // Refs fire synchronously while the component body runs, so callers that need
  // the real DOM nodes immediately (e.g. the imperative createProgressRing
  // below, or wrappers/video.ts) get them here — calling the component as a
  // function returns the HMR wrapper, NOT the <svg>, so don't rely on its return.
  ref?: (svg: SVGSVGElement) => void;
  circleRef?: (circle: SVGCircleElement) => void;
}

export const DEFAULT_STROKE_WIDTH = 3.5;

export function getProgressRingRadius(size: number, strokeWidth: number = DEFAULT_STROKE_WIDTH) {
  return size / 2 - strokeWidth * 2;
}

export function getProgressRingCircumference(size: number, strokeWidth: number = DEFAULT_STROKE_WIDTH) {
  return 2 * Math.PI * getProgressRingRadius(size, strokeWidth);
}

export default function ProgressRing(props: ProgressRingProps): JSX.Element {
  const strokeWidth = () => props.strokeWidth ?? DEFAULT_STROKE_WIDTH;
  const radius = () => getProgressRingRadius(props.size, strokeWidth());
  const circumference = () => getProgressRingCircumference(props.size, strokeWidth());
  const dashoffset = () => circumference() * (1 - Math.max(0, Math.min(1, props.progress || 0)));

  return (
    <svg
      ref={props.ref}
      class={classNames('progress-ring', props.class)}
      width={props.size}
      height={props.size}
      style={{transform: 'rotate(-90deg)'}}
    >
      <circle
        ref={props.circleRef}
        class="progress-ring__circle"
        stroke={props.stroke ?? 'white'}
        stroke-opacity={props.strokeOpacity ?? 0.3}
        stroke-width={strokeWidth()}
        cx={props.size / 2}
        cy={props.size / 2}
        r={radius()}
        fill="transparent"
        style={{
          'stroke-dasharray': `${circumference()} ${circumference()}`,
          'stroke-dashoffset': '' + dashoffset()
        }}
      />
    </svg>
  );
}

export interface ProgressRingHandle {
  element: SVGSVGElement;
  circle: SVGCircleElement;
  setProgress: (progress: number) => void;
  setSize: (size: number) => void;
  destroy: () => void;
}

export function createProgressRing(opts: Omit<ProgressRingProps, 'progress' | 'ref' | 'circleRef'> & {progress?: number}): ProgressRingHandle {
  return createRoot((dispose) => {
    const [progress, setProgress] = createSignal(opts.progress ?? 0);
    const [size, setSize] = createSignal(opts.size);
    let element: SVGSVGElement;
    let circle: SVGCircleElement;
    // Take the SVG from its ref because the component's return value is the HMR wrapper.
    ProgressRing({
      get size() {
        return size();
      },
      strokeWidth: opts.strokeWidth,
      stroke: opts.stroke,
      strokeOpacity: opts.strokeOpacity,
      class: opts.class,
      get progress() {
        return progress();
      },
      ref: (svg) => element = svg,
      circleRef: (c) => circle = c
    });

    return {element, circle, setProgress, setSize, destroy: dispose};
  });
}
