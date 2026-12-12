import {Component, mergeProps, onCleanup, onMount} from 'solid-js';

export interface PathDotProps {
  width?: number;
  height?: number;
  radius?: number;
  dotColor?: string;
  dotThickness?: number;
  dotLength?: number;
  duration?: number;
  reverse?: boolean;
  padding?: number;
  class?: string;
  onAnimationEnd?: () => void;
}

const PathDot: Component<PathDotProps> = (rawProps) => {
  const props = mergeProps(
    {
      width: 160,
      height: 100,
      radius: 20,
      dotColor: 'var(--primary-color)',
      dotThickness: 6,
      dotLength: 8,
      duration: 2,
      reverse: false,
      padding: 8
    },
    rawProps
  );

  const r = () => Math.min(props.radius, props.width / 2, props.height / 2);
  const w = () => props.width;
  const h = () => props.height;
  const pad = () => props.padding + props.dotThickness / 2;

  const d = () => {
    const x = pad();
    const y = pad();
    const W = w();
    const H = h();
    const R = r();
    return [
      `M ${x} ${y + R}`,
      `L ${x} ${y + H - R}`,
      `A ${R} ${R} 0 0 0 ${x + R} ${y + H}`,
      `L ${x + W - R} ${y + H}`
    ].join(' ');
  };

  const svgWidth = () => w() + pad() * 2;
  const svgHeight = () => h() + pad() * 2;

  const dashArray = () => `${props.dotLength} ${100 - props.dotLength}`;

  let dotPathRef: SVGPathElement | undefined;
  let animation: Animation | undefined;

  onMount(() => {
    if(!dotPathRef) return;

    const travel = 100 - props.dotLength * 2;
    const from = props.reverse ? `${-travel}` : '0';
    const to = props.reverse ? '0' : `${-travel}`;

    animation = dotPathRef.animate(
      [{strokeDashoffset: from}, {strokeDashoffset: to}],
      {
        duration: props.duration * 1000,
        easing: 'ease-in',
        fill: 'forwards',
        iterations: 1
      }
    );

    animation.finished
    .then(() => props.onAnimationEnd?.())
    .catch(() => {
    });
  });

  onCleanup(() => {
    animation?.cancel();
  });

  return (
    <svg
      class={props.class}
      width={svgWidth()}
      height={svgHeight()}
      viewBox={`0 0 ${svgWidth()} ${svgHeight()}`}
    >
      {/* Travelling dot */}
      <path
        ref={dotPathRef}
        d={d()}
        fill="none"
        stroke={props.dotColor}
        stroke-width={props.dotThickness}
        stroke-linecap="round"
        pathLength="100"
        stroke-dasharray={dashArray()}
        stroke-dashoffset={props.reverse ? `${-(100 - props.dotLength)}` : '0'}
      />
    </svg>
  );
};

export default PathDot;
