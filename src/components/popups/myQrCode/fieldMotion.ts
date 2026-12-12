import liteMode from '@helpers/liteMode';
import {nodeFrame} from '@helpers/schedulers';
import {onAppWindowChange} from '@helpers/appWindow';

export type FieldLayout =
  {surfaceWidth: number, surfaceHeight: number, canvasWidth: number, canvasHeight: number, periodWidth: number, periodHeight: number} |
  {draw: (x: number, y: number, time: number) => void, setPlaying: (playing: boolean) => void};

export function fieldCanvasSize(width: number, height: number, periodWidth: number, periodHeight: number) {
  return {width: Math.ceil(width + periodWidth), height: Math.ceil(height + periodHeight)};
}

const DRIFT_SPEED = 6.2, DRIFT_ANGLE = Math.atan2(-5.5, -3.5);
const GLIDE_TAU = 0.35, GLIDE_END = GLIDE_TAU * 8, MAX_FLING = 2600;
const SLOP = 8;
const VELOCITY_WINDOW = 100;
const wrap = (value: number, period: number) => value - Math.round(value / period) * period;

export default function attachFieldMotion(surface: HTMLElement, mover: HTMLElement, canStart: (target: HTMLElement) => boolean) {
  let layout: FieldLayout | undefined;
  let frame: () => void, last = 0;
  let driftX = 0, driftY = 0, panX = 0, panY = 0;
  let idleTime = 0, idleK = 1, resumeAt = 0, clock = 0;
  let pointerId = -1, startX = 0, startY = 0, baseX = 0, baseY = 0, moved = false;
  let samples: {x: number, y: number, t: number}[] = [];
  let gliding = false, glideStart = 0, glideFromX = 0, glideFromY = 0, glideVX = 0, glideVY = 0;

  // the surface's own window and its clock: the popup may stand in a Document PiP window, whose frames come while the
  // tab is in the background, and whose times count from its own start. It follows the app when it moves between them
  let view: Window = surface.ownerDocument.defaultView || window;
  const canMove = () => !!layout && !view.document.hidden && liteMode.isAvailable('motion');

  const apply = () => {
    if(!layout) {
      mover.style.transform = '';
      return;
    }

    const x = driftX + panX, y = driftY + panY;
    if('draw' in layout) {
      mover.style.transform = '';
      layout.draw(x, y, idleTime);
      return;
    }

    mover.style.transform = `translate(${(layout.surfaceWidth - layout.canvasWidth) / 2 + wrap(x, layout.periodWidth)}px, ${(layout.surfaceHeight - layout.canvasHeight) / 2 + wrap(y, layout.periodHeight)}px)`;
  };

  const step = (now: number) => {
    frame = undefined;
    if(!canMove()) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    clock += dt;

    if(pointerId !== -1 || gliding) resumeAt = clock + 0.25;
    const target = clock < resumeAt ? 0 : 1;
    idleK += (target - idleK) * (1 - Math.exp(-dt / (target < idleK ? 0.07 : 0.45)));
    const idleDt = dt * idleK;
    idleTime += idleDt;
    const heading = DRIFT_ANGLE + 1.2 * Math.sin(0.025 * idleTime) + 0.6 * Math.sin(0.016 * idleTime + 1);
    driftX += Math.cos(heading) * DRIFT_SPEED * idleDt;
    driftY += Math.sin(heading) * DRIFT_SPEED * idleDt;

    if(gliding) {
      const t = (now - glideStart) / 1000;
      const f = GLIDE_TAU * (1 - Math.exp(-t / GLIDE_TAU));
      panX = glideFromX + glideVX * f;
      panY = glideFromY + glideVY * f;
      if(t > GLIDE_END) gliding = false;
    }

    apply();
    frame = nodeFrame(surface, step);
  };

  const start = () => {
    if(frame || !canMove()) return;
    last = 0;
    frame = nodeFrame(surface, step);
  };

  const stop = () => {
    frame?.();
    frame = undefined;
  };

  /**
   * The velocity over the last moments before `now`, capped. The times are the events' own: a busy frame delays their
   * handlers, and a release handled late would find the moves before it too old
   */
  const velocity = (now: number) => {
    const recent = samples.filter((sample) => now - sample.t <= VELOCITY_WINDOW);
    if(recent.length < 2) return {x: 0, y: 0};
    const first = recent[0], end = recent[recent.length - 1];
    const dt = (end.t - first.t) / 1000;
    if(dt <= 0) return {x: 0, y: 0};
    let x = (end.x - first.x) / dt, y = (end.y - first.y) / dt;
    const speed = Math.hypot(x, y);
    if(speed > MAX_FLING) {
      x *= MAX_FLING / speed;
      y *= MAX_FLING / speed;
    }

    return {x, y};
  };

  // the press is followed over the whole window, as its events come in, before anything under it may stop them: a
  // pointer flung off the surface before the drag has begun (and with it the capture) keeps moving the field
  const listen = (on: boolean) => {
    for(const [type, listener] of [['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp]] as const) {
      if(on) view.addEventListener(type, listener, true);
      else view.removeEventListener(type, listener, true);
    }

    if(on) view.addEventListener('blur', drop);
    else view.removeEventListener('blur', drop);
  };

  // a press whose release the window may never hear (it lost the focus, and the button was let go elsewhere): it ends
  // where it stands, with no glide; so does one a new press finds still on record
  const drop = () => {
    if(pointerId === -1) return;
    pointerId = -1;
    listen(false);
  };

  const onDown = (event: PointerEvent) => {
    if(!event.isPrimary || event.button > 0) return;
    drop();
    if(!canMove() || !canStart(event.target as HTMLElement)) return;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    baseX = panX;
    baseY = panY;
    moved = false;
    gliding = false;
    samples = [{x: startX, y: startY, t: event.timeStamp}];
    listen(true);
  };

  const onMove = (event: PointerEvent) => {
    if(event.pointerId !== pointerId) return;
    const dx = event.clientX - startX, dy = event.clientY - startY;
    if(!moved) {
      if(Math.hypot(dx, dy) <= SLOP) return;
      moved = true;
      surface.setPointerCapture(pointerId);
    }

    track(event);
  };

  const track = (event: PointerEvent) => {
    panX = baseX + event.clientX - startX;
    panY = baseY + event.clientY - startY;
    samples.push({x: event.clientX, y: event.clientY, t: event.timeStamp});
    if(samples.length > 20) samples.shift();
  };

  const onUp = (event: PointerEvent) => {
    if(event.pointerId !== pointerId) return;
    drop();
    if(!moved || event.type !== 'pointerup') return;
    track(event);
    const {x, y} = velocity(event.timeStamp);
    if(!x && !y) return;
    glideFromX = panX;
    glideFromY = panY;
    glideVX = x;
    glideVY = y;
    glideStart = view.performance.now();
    gliding = true;
  };

  const syncPlaying = () => {
    if(layout && 'setPlaying' in layout) layout.setPlaying(canMove());
  };

  const onVisibility = () => {
    view.document.hidden ? stop() : start();
    syncPlaying();
  };

  const refresh = () => {
    apply();
    start();
    syncPlaying();
  };

  surface.addEventListener('pointerdown', onDown);
  view.document.addEventListener('visibilitychange', onVisibility);

  const offWindowChange = onAppWindowChange((next) => {
    drop();
    gliding = false;
    stop();
    view.document.removeEventListener('visibilitychange', onVisibility);
    view = next;
    view.document.addEventListener('visibilitychange', onVisibility);
    // The window-change callback runs before the popup moves. Resume in a microtask so the next frame uses the surface's new window.
    queueMicrotask(() => {
      last = 0;
      refresh();
    });
  });

  return {
    update(next?: FieldLayout) {
      layout = next;
      if(!layout) stop();
      refresh();
    },

    refresh,

    destroy() {
      stop();
      drop();
      surface.removeEventListener('pointerdown', onDown);
      view.document.removeEventListener('visibilitychange', onVisibility);
      offWindowChange();
    }
  };
}
