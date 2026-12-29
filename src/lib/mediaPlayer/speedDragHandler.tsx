import {batch, createEffect, createSignal, onCleanup, onMount, Show} from 'solid-js';
import {render} from 'solid-js/web';

import ListenerSetter from '@helpers/listenerSetter';
import {bindActiveWindowListener} from '@helpers/appWindow';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import {IconTsx} from '@components/iconTsx';
import clamp from '@helpers/number/clamp';
import keepLeftToRight from '@helpers/dom/keepLeftToRight';
import {IS_MOBILE} from '@environment/userAgent';

import {i18n} from '@lib/langPack';
import classNames from '@helpers/string/classNames';

type SpeedDragHandlerProps = {
  video: HTMLVideoElement;
  onShowSpeed: () => void;
  onHideSpeed: () => void;
};

type InternalSpeedDragHandlerProps = SpeedDragHandlerProps & {
  controlsRef: (value: SpeedDragHandlerControls) => void;
};

type SpeedDragHandlerControls = {
  isChangingSpeed: () => boolean;
};


const HIDE_TIP_MOUSE_MOVE_THRESHOLD = 2;
const SHOW_TIP_TIMEOUT = 200;
const HIDE_TIP_TIMEOUT = 1500;

const SPEED_PER_PX = 1 / 100;
const SPEED_MULTIPLIER_WHEN_BELOW_ONE = 0.2;
const MAX_SPEED = 5;
const MIN_SPEED = 0.2;


export function SpeedDragHandler(props: InternalSpeedDragHandlerProps) {
  const [currentSpeed, setCurrentSpeed] = createSignal(appMediaPlaybackController.playbackRate);

  const [showSpeed, setShowSpeed] = createSignal(false);
  const [hideSpeedTip, setHideSpeedTip] = createSignal(true);
  const [mouseCoords, setMouseCoords] = createSignal<[number, number]>([0, 0]);

  const controls: SpeedDragHandlerControls = {
    isChangingSpeed: () => showSpeed()
  };
  props.controlsRef(controls);

  let speedTipRef!: HTMLDivElement;

  const listenerSetter = new ListenerSetter();

  onMount(() => {
    let initialMousePosition: [number, number] | undefined;
    let pointerId: number;
    let showTimeout = 0;
    let initialSpeed = 1;
    let additionalSpeed = 0;

    // the video's own while it is held: the controller's is the setting, kept for every video after this one
    const setSpeed = (speed: number) => {
      props.video.playbackRate = speed;
      setCurrentSpeed(speed);
    };

    function show() {
      const pos = initialMousePosition;
      if(!pos) return;
      const rect = props.video.getBoundingClientRect();

      batch(() => {
        setShowSpeed(true);
        setMouseCoords([
          pos[0] - rect.left,
          pos[1] - rect.top
        ]);
      });

      setSpeed(additionalSpeed ? Math.min(initialSpeed + additionalSpeed, MAX_SPEED) : props.video.playbackRate);

      window.setTimeout(() => {
        if(!speedTipRef) return;
        const speedTipRect = speedTipRef.getBoundingClientRect();
        if(
          speedTipRect.left < rect.left ||
          speedTipRect.top < rect.top ||
          speedTipRect.right > rect.right ||
          speedTipRect.bottom > rect.bottom
        ) {
          setHideSpeedTip(true);
        } else {
          setHideSpeedTip(false);
        }

        setTimeout(() => {
          if(!hideSpeedTip()) setHideSpeedTip(true);
        }, HIDE_TIP_TIMEOUT);
      }, 0);
    }

    listenerSetter.add(props.video)('pointerdown', (e) => {
      // a second finger would take the speed held down for the usual one
      if(e.button || props.video.paused || initialMousePosition) return;

      initialMousePosition = [e.clientX, e.clientY];
      pointerId = e.pointerId;
      initialSpeed = props.video.playbackRate;

      if(!IS_MOBILE && areSpeedsEqual(initialSpeed, 1)) {
        additionalSpeed = 1;
      }
      if(IS_MOBILE) {
        additionalSpeed = initialSpeed;
      }

      showTimeout = window.setTimeout(() => {
        show();
      }, SHOW_TIP_TIMEOUT);
    });

    // drag and release track on the WINDOW the app is in (the tab, or the Document PiP window): in PiP the pointer events fire on the PiP window and would never arrive otherwise
    const disposePointerMove = bindActiveWindowListener((w) => w, 'pointermove', (e) => {
      if(!initialMousePosition || e.pointerId !== pointerId || IS_MOBILE) return;

      const moveX = e.clientX - initialMousePosition[0];

      const startSpeed = initialSpeed + additionalSpeed;
      const changedSpeed = moveX * SPEED_PER_PX;

      let newSpeed: number;

      if(startSpeed < 1) {
        const borrowedUnits = Math.min((1 - startSpeed) / SPEED_MULTIPLIER_WHEN_BELOW_ONE, changedSpeed);

        newSpeed = startSpeed +
          borrowedUnits * SPEED_MULTIPLIER_WHEN_BELOW_ONE +
          Math.max(0, changedSpeed - borrowedUnits);
      } else if(startSpeed + changedSpeed < 1) {
        newSpeed = 1 - (1 - startSpeed - changedSpeed) * SPEED_MULTIPLIER_WHEN_BELOW_ONE;
      } else {
        newSpeed = startSpeed + changedSpeed;
      }

      newSpeed = clamp(newSpeed, MIN_SPEED, MAX_SPEED);

      if(!areSpeedsEqual(props.video.playbackRate, newSpeed)) {
        setSpeed(newSpeed);
      }

      if(!initialMousePosition || hideSpeedTip()) return;

      const move = Math.hypot(
        moveX,
        e.clientY - initialMousePosition[1]
      );

      if(move > HIDE_TIP_MOUSE_MOVE_THRESHOLD) {
        setHideSpeedTip(true);
        window.clearTimeout(showTimeout);
        setShowSpeed(true);
      };
    });

    const release = (e: PointerEvent) => {
      if(!initialMousePosition || e.pointerId !== pointerId) return;

      window.clearTimeout(showTimeout);
      batch(() => {
        setHideSpeedTip(true);
        setShowSpeed(false);
        setMouseCoords([0, 0]);
      });
      initialMousePosition = undefined;

      setSpeed(initialSpeed);
      additionalSpeed = 0;
    };

    const disposePointerUp = bindActiveWindowListener((w) => w, 'pointerup', release);
    const disposePointerCancel = bindActiveWindowListener((w) => w, 'pointercancel', release);

    listenerSetter.add(appMediaPlaybackController)('playbackParams', () => {
      setCurrentSpeed(props.video.playbackRate);
    });

    onCleanup(() => {
      window.clearTimeout(showTimeout);
      disposePointerMove();
      disposePointerUp();
      disposePointerCancel();
    });
  });

  createEffect(() => {
    if(showSpeed()) {
      props.onShowSpeed();
      if(props.video) {
        props.video.dataset.wasChangingSpeed = 'true';
      }

      onCleanup(() => {
        props.onHideSpeed();

        if(props.video) {
          setTimeout(() => {
            delete props.video.dataset.wasChangingSpeed;
          }, 100);
        }
      });
    }
  });

  onCleanup(() => {
    listenerSetter.removeAll();
  });

  const formattedSpeed = () => currentSpeed().toFixed(1).replace(/\.0$/, '');

  return (
    <Show when={showSpeed()}>
      <div
        class="speed-drag-handler__speed"
        style={{
          '--animation-duration-multiplier': currentSpeed()
        }}
      >
        <div class="speed-drag-handler__speed-number">
          {formattedSpeed()}x
        </div>
        <div class="speed-drag-handler__speed-arrows">
          <SpeedArrowRight />
          <SpeedArrowRight class="speed-drag-handler__speed-arrow-right-last" />
        </div>
      </div>

      <div
        ref={speedTipRef}
        class="speed-drag-handler__speed-tip"
        classList={{
          'speed-drag-handler__speed-tip--visible': !hideSpeedTip() && !IS_MOBILE
        }}
        style={{
          '--left': mouseCoords()[0] + 'px',
          '--top': mouseCoords()[1] + 'px'
        }}
      >
        <div class="speed-drag-handler__speed-tip-arrows">
          <IconTsx icon="arrow_prev" />
          <IconTsx icon="arrow_next" />
        </div>
        <div class="speed-drag-handler__speed-tip-description" dir="auto">
          {i18n('PlaybackRateDragTip')}
        </div>
      </div>
    </Show>
  );
}


export function createSpeedDragHandler(props: SpeedDragHandlerProps) {
  const element = document.createElement('div');
  keepLeftToRight(element);
  let controls: SpeedDragHandlerControls;

  const dispose = render(
    () => (
      <SpeedDragHandler
        controlsRef={(value) => {
          controls = value
        }}
        {...props}
      />
    ),
    element
  );

  return {
    element,
    get controls() {
      return controls;
    },
    dispose
  };
}

function areSpeedsEqual(a: number, b: number) {
  return a.toFixed(1) === b.toFixed(1);
}

function SpeedArrowRight(props: {class?: string}) {
  return (
    <svg class={classNames('speed-drag-handler__speed-arrow-right', props.class)} width="8" height="11" viewBox="0 0 8 11" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path opacity="0.7" d="M0 1.5V9.5C0 10.324 0.940764 10.7944 1.6 10.3L6.93333 6.3C7.46667 5.9 7.46667 5.1 6.93333 4.7L1.6 0.7C0.940764 0.205573 0 0.675955 0 1.5Z" fill="currentColor"/>
    </svg>
  );
}
