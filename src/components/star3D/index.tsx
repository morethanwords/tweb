import {createEffect, createMemo, createSignal, JSX, on, onCleanup, Show, untrack} from 'solid-js';
import classNames from '@helpers/string/classNames';
import liteMode from '@helpers/liteMode';
import themeController from '@helpers/themeController';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import rootScope from '@lib/rootScope';
import {onAppWindowChange, requestAppWindowFrame} from '@helpers/appWindow';
import {useObserveResize} from '@hooks/useObserveResize';
import useAnimationPlaying from '@hooks/useAnimationPlaying';
import {useIsCleaned} from '@hooks/useIsCleaned';
import {computeFinalBackgroundColor} from '@components/messageSpoilerOverlay/utils';
import {createStar, isSupported, type Star, type StarKind} from '@vendor/telegram-3d-star/src/index';
import type {Look} from '@vendor/telegram-3d-star/src/options';
import {getStar3DFieldWidth, getStar3DLook, getStar3DMotion} from '@components/star3D/policy';
import {getStar3DPoster, loadStar3DAssets} from '@components/star3D/assets';
import styles from '@components/star3D/star3D.module.scss';

function findClip(element: HTMLElement): HTMLElement {
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  for(let el = element.parentElement; el && el !== doc.body; el = el.parentElement) {
    if(view.getComputedStyle(el).overflowX !== 'visible') return el;
  }

  return doc.documentElement;
}

export default function Star3D(props: {
  kind: StarKind,
  size: number,
  active?: boolean,
  class?: string
}): JSX.Element {
  const [root, setRoot] = createSignal<HTMLDivElement>();
  const [look, setLook] = createSignal<Look>(undefined, {
    equals: (a, b) => a?.theme === b?.theme && a?.background === b?.background
  });
  const [failed, setFailed] = createSignal(false);
  const [star, setStar] = createSignal<Star>();
  const [canvas, setCanvas] = createSignal<HTMLCanvasElement>();
  const [field, setField] = createSignal<HTMLCanvasElement>();
  const [playing, observePlaying] = useAnimationPlaying();
  const [ownerDocument, setOwnerDocument] = createSignal<Document>();

  const motion = createMemo(() => getStar3DMotion(liteMode.getAnimationLevel()), undefined, {
    equals: (a, b) => a?.autoplay === b?.autoplay && a?.interactive === b?.interactive
  });
  const live = createMemo(() => !!motion() && !failed() && isSupported());
  const hasLook = createMemo(() => !!look());

  const readLook = () => {
    setLook(getStar3DLook(computeFinalBackgroundColor(root(), Infinity), themeController.isNight()));
  };

  let cancelRead: () => void;
  const scheduleRead = () => {
    if(cancelRead || untrack(look)) return;
    cancelRead = requestAppWindowFrame(() => {
      cancelRead = undefined;
      const element = untrack(root);
      if(element?.isConnected && element.offsetWidth) readLook();
    });
  };
  onCleanup(() => cancelRead?.());

  createEffect(() => {
    if(root()) scheduleRead();
  });
  createEffect(on(() => props.active, () => scheduleRead(), {defer: true}));
  useObserveResize(root, scheduleRead);

  createEffect(() => {
    const element = root();
    if(!element) return;
    setOwnerDocument(element.ownerDocument);
    // * the window is set before the app's nodes are moved: the document is read once they have been
    onCleanup(onAppWindowChange(() => {
      // * a frame requested from the old window dies with it: ask again in the new one
      cancelRead?.();
      cancelRead = undefined;
      scheduleRead();
      queueMicrotask(() => setOwnerDocument(untrack(root)?.ownerDocument));
    }));
  });

  subscribeOn(rootScope)('theme_changed', () => {
    if(untrack(look)) readLook();
  });

  createEffect(() => {
    if(live()) loadStar3DAssets().catch(() => {});
  });

  // * the package takes its motion once: a new level is a new star, on a new canvas
  // * the package binds to the window of its canvas at creation: another document is a new star as well
  createEffect(on([live, motion, hasLook, ownerDocument], ([live, motion, hasLook, ownerDocument]) => {
    if(!live || !hasLook || !ownerDocument) return;

    const isCleaned = useIsCleaned();
    const element = ownerDocument.createElement('canvas');
    element.classList.add(styles.canvas);
    if(motion.interactive) element.classList.add(styles.interactive);
    element.setAttribute('aria-hidden', 'true');
    const particles = ownerDocument.createElement('canvas');
    particles.classList.add(styles.field);
    particles.setAttribute('aria-hidden', 'true');
    setField(particles);
    setCanvas(element);

    let created: Star;
    const {theme, background} = untrack(look);
    loadStar3DAssets()
    .then((assets) => isCleaned() ? undefined : createStar(element, {
      kind: untrack(() => props.kind),
      theme,
      background,
      assets,
      particles,
      ...motion
    }))
    .then((star) => {
      if(!star) return;
      if(isCleaned()) {
        star.destroy();
        return;
      }

      created = star;
      setStar(star);
    }, () => {
      if(!isCleaned()) setFailed(true);
    });

    onCleanup(() => {
      setStar(undefined);
      setCanvas(undefined);
      setField(undefined);
      created?.destroy();
    });
  }));

  createEffect(() => {
    const l = look(), s = star();
    if(s && l) s.setTheme(l.theme, l.background);
  });

  createEffect(() => {
    star()?.setKind(props.kind);
  });

  createEffect(() => {
    const s = star();
    if(!s) return;
    if(playing() && props.active !== false) s.resume();
    else s.pause();
  });

  createEffect(() => {
    const element = root();
    if(!element) return;
    observePlaying({
      observeElement: element,
      controlled: true,
      type: 'star'
    });
  });

  const clip = createMemo(() => field() && root() ? findClip(root()) : undefined);
  const fitField = () => {
    const element = untrack(field), box = untrack(root), clipElement = untrack(clip);
    if(!element || !box || !clipElement) return;
    const clipRect = clipElement.getBoundingClientRect(), starRect = box.getBoundingClientRect();
    const middle = clipRect.left + clipElement.clientLeft + clipElement.clientWidth / 2;
    let offset = starRect.left + starRect.width / 2 - middle;
    if(Math.abs(offset) > clipElement.clientWidth / 2) offset = 0;
    element.style.width = getStar3DFieldWidth(clipElement.clientWidth, offset) + 'px';
  };
  // Fit each replacement canvas immediately because observing the same clipping element need not produce a new resize report.
  createEffect(() => {
    if(field() && clip()) fitField();
  });
  useObserveResize(clip, fitField);

  const poster = createMemo(() => {
    const l = look();
    return l && !live() && getStar3DPoster(props.kind, l.theme);
  });

  return (
    <div
      ref={setRoot}
      class={classNames(styles.star, props.class)}
      style={{'--star-size': props.size + 'px'}}
      aria-hidden="true"
    >
      <Show when={poster()} fallback={<>{field()}{canvas()}</>}>
        <img
          class={styles.canvas}
          src={poster().src}
          srcset={poster().srcset}
          alt=""
          draggable={false}
        />
      </Show>
    </div>
  );
}
