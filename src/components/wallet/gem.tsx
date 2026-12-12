/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {Accessor, createMemo, createSignal, onCleanup, onMount, Show} from 'solid-js';
import liteMode from '@helpers/liteMode';
import classNames from '@helpers/string/classNames';
import useReducedMotion from '@stores/reducedMotion';
import {IconTsx} from '@components/iconTsx';
import {Appearance, GemStyle, GemView} from '@components/wallet/visual/gem/stage';
import {pixelRatio} from '@components/wallet/visual/dom';
import {clock} from '@components/wallet/visual/clock';
import {addWalletFrameClient} from '@components/wallet/frameLoop';
import styles from '@components/wallet/gem.module.scss';

type WalletGemProps = {
  size: number,
  widthPoints: number,
  appearance?: Appearance,
  visible: Accessor<boolean>,
  style?: Partial<GemStyle>,
  class?: string,
  burst?: boolean,
  holdStill?: Accessor<boolean>,
  onGem?: (gem: GemView) => () => void,
  beforeFrame?: (gem: GemView, now: number) => void,
  pointerByHost?: boolean,
  fallbackClass?: string
};

export default function WalletGem(props: WalletGemProps) {
  const reducedMotion = useReducedMotion();
  const [failed, setFailed] = createSignal(false);
  const flat = createMemo(() => {
    reducedMotion();
    return failed() || !liteMode.isAvailable('animations');
  });
  const still = createMemo(() => {
    reducedMotion();
    return !liteMode.isAvailable('motion') || !!props.holdStill?.();
  });

  return (
    <div class={classNames(styles.gem, props.class)} style={{width: props.size + 'px', height: props.size + 'px'}}>
      <Show
        when={!flat() && (still() ? 'still' : 'live')}
        keyed
        fallback={<IconTsx icon="gram_filled" class={classNames(styles.fallback, props.fallbackClass)} style={{'font-size': props.widthPoints + 'px'}} />}
      >
        {(mode) => <WalletGemCanvas {...props} still={mode === 'still'} onFail={() => setFailed(true)} />}
      </Show>
    </div>
  );
}

function WalletGemCanvas(props: WalletGemProps & {still: boolean, onFail: () => void}) {
  let canvas: HTMLCanvasElement;

  onMount(() => {
    let gem: GemView;
    try {
      gem = new GemView(canvas, {
        appearance: props.appearance ?? Appearance.blue,
        rotationSpeed: 2 * Math.PI / 26,
        widthPoints: props.widthPoints,
        lightBackground: true,
        backgroundStars: !!props.burst,
        starEmission: 0.28,
        burstSize: 0.25,
        starZoom: 0.55,
        ...props.style
      });
    } catch(err) {
      props.onFail();
      return;
    }

    gem.setSize(props.size, pixelRatio());
    if(props.still) {
      gem.render(0);
      onCleanup(() => gem.destroy());
      return;
    }

    const cancelBurst = props.burst ? clock.after(0.15, () => gem.burst()) : undefined;
    const draw = (now: number) => {
      props.beforeFrame?.(gem, now);
      gem.render(now);
    };

    const detach = addWalletFrameClient({
      frame: draw,
      isVisible: props.visible,
      element: canvas,
      onHidden: () => gem.resetClock()
    });

    const onClick = () => gem.kick(9, 1.2);
    if(!props.pointerByHost) canvas.addEventListener('click', onClick);
    const release = props.onGem?.(gem);
    // Draw the first frame directly because the host may already have paused its frame loop.
    draw(clock.now());
    onCleanup(() => {
      release?.();
      cancelBurst?.();
      canvas.removeEventListener('click', onClick);
      detach();
      gem.destroy();
    });
  });

  return (
    <canvas
      ref={canvas}
      class={classNames(styles.canvas, (props.still || props.pointerByHost) && styles.still)}
      style={{width: props.size + 'px', height: props.size + 'px'}}
      aria-hidden="true"
    />
  );
}
