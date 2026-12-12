import {createEffect, createSignal, on, onCleanup, onMount, Show, untrack} from 'solid-js';
import type Chat from '@components/chat/chat';
import animationIntersector, {AnimationItemWrapper} from '@components/animationIntersector';
import {IconTsx} from '@components/iconTsx';
import {getPageButtonClasses} from '@components/instantViewFormatting';
import {PreloaderTsx} from '@components/putPreloader';
import A11yButton from '@components/a11yButton';
import {reachPoint, stageInBlock, stageInChat, WidgetStage} from '@components/widgetSandbox/staging';
import Modes from '@config/modes';
import classNames from '@helpers/string/classNames';
import noop from '@helpers/noop';
import I18n, {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {handleWidgetAction} from '@lib/widgetSandbox/actions';
import {getWidgetClaim, setWidgetClaim, WIDGET_ATTRIBUTE} from '@lib/widgetSandbox/gestures';
import {getRememberedWidgetHeight, getWidgetFixedHeight, rememberWidgetHeight, WIDGET_MIN_WIDTH} from '@lib/widgetSandbox/sizing';
import {
  checkLiveWidgets,
  getWidgetLocale,
  isWidgetSandboxSupported,
  LiveWidget,
  loadWidgetRuntime,
  registerLiveWidget,
  resolveWidgetTransport,
  widgetEngineCount,
  widgetRendererKind,
  WidgetEngine,
  WidgetRuntime,
  widgetSuspend,
  widgetTransport
} from '@lib/widgetSandbox/runtime';
import type {
  BubbleGesture,
  ResizeAnchor,
  WidgetContext,
  WidgetData,
  WidgetHostOptions,
  WidgetStorage,
  WidgetSyncTransport
} from 'widget-sandbox/host/widget-host';
import type {AppManagers} from '@lib/managers';
import {trackWidgetCarrier} from '@lib/widgetSandbox/publicData';
import type {WidgetStorageBinding} from '@lib/widgetSandbox/storage';
import {getWidgetTheme, watchChatTheme} from '@lib/widgetSandbox/theme';
import liteMode from '@helpers/liteMode';
import {measureContentSafeArea, NO_CONTENT_SAFE_AREA} from '@lib/widgetSandbox/safeArea';
import themeController from '@helpers/themeController';
import type {ContentSafeArea, WidgetHost} from 'widget-sandbox/host/widget-host';
import styles from '@components/widgetSandbox/widgetBlock.module.scss';

export type WidgetScroller = {container: HTMLElement, scrollPosition: number, setScrollPositionSilently: (value: number) => void};

type WidgetState = 'idle' | 'waiting' | 'starting' | 'running' | 'parked' | 'stopped' | 'crashed' | 'failed';

type Preparation = {runtime: WidgetRuntime, storage: WidgetStorage, transport: WidgetSyncTransport, engine?: WidgetEngine};

const MAX_CRASHES = 2;
const CHAT_THEME_WAIT_MS = 1000;

const crashes = new Map<string, {html: string, count: number}>();

// Taps and double taps belong to a running widget alone (docs/sdk-v1.md §5.5): in the shadow renderer they would
// otherwise bubble on to the bubble's own handlers (its menu on a tap, its reaction on a double click); a stopped or a
// parked picture's are the bubble's. The context menu, touches and the wheel go on: the bubble's, unless the widget claims
// them (onGestureClaim). The iframe keeps its events to itself anyway.
const OWN_EVENTS = ['pointerdown', 'mousedown', 'click', 'dblclick'] as const;

// Move the staged frame in during connection so the chat measures the bubble with the widget's rendered height.
class WidgetSlotElement extends HTMLElement {
  public onConnect: () => void;

  public connectedCallback() {
    this.onConnect?.();
  }
}

const SLOT_TAG = 'tweb-widget-slot';
if(!customElements.get(SLOT_TAG)) customElements.define(SLOT_TAG, WidgetSlotElement);

/**
 * A promise the chat's bubble batch waits on that runs `start` only then: by the time the chat waits for a bubble's
 * media the bubble is complete, and the classes that set its width (the share button beside a channel post, the
 * side it is on) come after the widget is made.
 */
function startWhenAwaited(start: () => Promise<void>): Promise<void> {
  let started: Promise<void>;
  const run = () => started ??= start();
  return {
    then: (onFulfilled, onRejected) => run().then(onFulfilled, onRejected),
    catch: (onRejected) => run().catch(onRejected),
    finally: (onFinally) => run().finally(onFinally),
    [Symbol.toStringTag]: 'Promise'
  } as Promise<void>;
}

const NEAR_MARGIN = '100% 0px';
const nearObservers = new WeakMap<Element, {observer: IntersectionObserver, callbacks: Map<Element, () => void>}>();

function whenNear(element: HTMLElement, root: HTMLElement | undefined, callback: () => void) {
  const key = root ?? element.ownerDocument.documentElement;
  let entry = nearObservers.get(key);
  if(!entry) {
    const callbacks = new Map<Element, () => void>();
    const view = element.ownerDocument.defaultView ?? window;
    const observer = new view.IntersectionObserver((entries) => {
      for(const {target, isIntersecting} of entries) {
        const fn = isIntersecting && callbacks.get(target);
        if(!fn) continue;
        callbacks.delete(target);
        observer.unobserve(target);
        fn();
      }
    }, {root, rootMargin: NEAR_MARGIN});
    nearObservers.set(key, entry = {observer, callbacks});
  }

  const {observer, callbacks} = entry;
  callbacks.set(element, callback);
  observer.observe(element);
  return () => {
    if(callbacks.delete(element)) observer.unobserve(element);
  };
}

export default function WidgetBlock(props: {
  html: string,
  width?: number,
  height?: number,
  class?: string,
  chat?: Chat,
  widgetKey: string,
  storage?: WidgetStorageBinding,
  loadPromises?: Promise<any>[],
  lazy?: boolean,
  whenOutOfSight?: (onOutOfSight: () => void) => () => void,
  layout?: () => string,
  onLayout?: (element: HTMLElement) => void,
  onBubbleGesture?: (gesture: BubbleGesture) => void,
  data?: WidgetData,
  context?: WidgetContext,
  isProtected?: boolean,
  onRequest?: WidgetHostOptions['onRequest'],
  onWallet?: WidgetHostOptions['onWallet'],
  onCopyText?: (text: string) => void,
  publicData?: {widgetId: string, peerId: PeerId, mid: number, managers: AppManagers},
  scrollable?: WidgetScroller,
  timeOver?: () => HTMLElement | undefined
}) {
  let element: HTMLDivElement;
  let host: WidgetHost;
  let frame: HTMLDivElement;
  let next: {host: WidgetHost, frame: HTMLDivElement, stage: WidgetStage, loaded: boolean};
  const dropNext = () => {
    next?.host.destroy();
    next?.stage.dispose();
    next = undefined;
  };
  let unregisterLive: () => void;
  let releaseHold: () => void;
  // Release the selection hold when the widget goes away because touchend may still target the removed frame.
  const endHold = () => {
    releaseHold?.();
    releaseHold = undefined;
  };
  let disposed = false;
  let entered = false;
  const whenEntered: (() => void)[] = [];
  let generation = 0;
  const [state, setState] = createSignal<WidgetState>('idle');
  const [inView, setInView] = createSignal(true);
  const [watching, setWatching] = createSignal(false);
  const preview = untrack(() => props.context?.preview);
  const ownsInput = () => !preview && state() === 'running';
  const widgetKey = untrack(() => props.widgetKey);
  const [height, setHeight] = createSignal(getRememberedWidgetHeight(widgetKey));
  const supported = isWidgetSandboxSupported();
  const fixedHeight = () => getWidgetFixedHeight(props.height);
  const sendChanged = <T, >(send: (target: WidgetHost, value: T) => void) => {
    const sent = new WeakMap<WidgetHost, string>();
    return {
      send: (target: WidgetHost, value: T) => {
        const json = JSON.stringify(value);
        if(sent.get(target) === json) return;
        sent.set(target, json);
        send(target, value);
      },
      remember: (target: WidgetHost, value: T) => sent.set(target, JSON.stringify(value))
    };
  };
  const theme = (from: HTMLElement = element) => getWidgetTheme(from, themeController.isNight() ? 'dark' : 'light');
  const themes = sendChanged<ReturnType<typeof getWidgetTheme>>((target, value) => target.setTheme(value));
  const applyTheme = (target: WidgetHost, from?: HTMLElement) => themes.send(target, theme(from));
  const isProtected = () => !!props.isProtected;
  const reducedMotion = () => !liteMode.isAvailable('motion');
  const protections = sendChanged<boolean>((target, value) => target.setProtected(value));
  const motions = sendChanged<boolean>((target, value) => target.setReducedMotion(value));
  const showsPlaceholder = () => !supported || state() === 'waiting' || state() === 'starting' || state() === 'crashed' || state() === 'failed';

  const measureSafeArea = () => measureContentSafeArea(element, untrack(() => props.timeOver?.()), I18n.getIsRTL());
  const safeAreas = sendChanged<ContentSafeArea>((target, area) => target.setContentSafeArea(area));
  const applySafeArea = safeAreas.send;
  const updateSafeArea = () => {
    if(host && element.isConnected) applySafeArea(host, measureSafeArea());
    if(!next) return;
    const {stage} = next;
    if(stage.overlay) applySafeArea(next.host, measureContentSafeArea(stage.container, stage.overlay, I18n.getIsRTL()));
    else if(element.isConnected) applySafeArea(next.host, measureSafeArea());
  };

  const slot = document.createElement(SLOT_TAG) as WidgetSlotElement;
  slot.className = classNames(styles.Slot, preview && styles.IsPreview);
  if(preview) slot.inert = true;
  else OWN_EVENTS.forEach((type) => slot.addEventListener(type, (e) => {
    if(untrack(ownsInput)) e.stopPropagation();
  }));
  // never the browser's menu over a widget: a right click or a hold on `touch-action: none` is the widget's (the
  // renderer gives it its own contextmenu), any other the bubble's
  slot.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if(getWidgetClaim(element)?.hold) e.stopPropagation();
  });
  slot.onConnect = () => {
    if(entered) {
      host?.rebind();
      next?.host.rebind();
      return;
    }

    entered = true;
    for(const fn of whenEntered.splice(0)) {
      try {
        fn();
      } catch(err) {
        console.error('[widget] failed to start', err);
        setState('failed');
      }
    }

    if(!host && untrack(state) === 'idle' && generation) setState('starting');
  };
  const onEntered = (fn: () => void) => entered ? fn() : whenEntered.push(fn);

  let markComplete: () => void;
  const bubbleComplete = new Promise<void>((resolve) => markComplete = resolve);

  const crashCount = () => {
    const entry = crashes.get(widgetKey);
    return entry?.html === props.html ? entry.count : 0;
  };
  const endRun = () => {
    if(untrack(state) === 'running' && untrack(crashCount)) crashes.delete(widgetKey);
  };

  const live: LiveWidget = {
    visible: undefined,
    lastVisibleAt: 0,
    park: () => {
      unregisterLive = undefined;
      if(state() === 'stopped') return;
      endRun();
      endHold();
      host?.suspend();
      props.storage?.flush();
      setState('parked');
    }
  };

  const playback: AnimationItemWrapper = {
    // Start unpaused so the intersector can pause a widget that has already drawn before entering out of view.
    paused: false,
    autoplay: true,
    loop: true,
    pause: () => {
      playback.paused = true;
      live.visible = false;
      setInView(false);
      host?.setVisible(false);
      props.storage?.flush();
      checkLiveWidgets();
    },
    play: () => {
      playback.paused = false;
      live.visible = true;
      live.lastVisibleAt = Date.now();
      setInView(true);
      host?.setVisible(true);
    },
    remove: noop
  };

  const measureBlock = () => {
    const scrollable: WidgetScroller = props.scrollable ?? props.chat?.bubbles?.scrollable;
    if(!scrollable || !element.isConnected) return;
    // Use the bubbles viewport because the chat scroller extends beneath the topbar and input field.
    const view = (props.scrollable ? scrollable.container : props.chat.bubblesViewport ?? scrollable.container).getBoundingClientRect();
    return {scrollable, view, rect: element.getBoundingClientRect()};
  };
  const getAnchoredEdge = (measured: ReturnType<typeof measureBlock>, anchor: ResizeAnchor) => {
    if(!measured) return;
    const {scrollable, view, rect} = measured;
    if(rect.bottom > view.top && (anchor !== 'bottom' || rect.top >= view.bottom)) return;
    return {scrollable, bottom: rect.bottom};
  };
  const readAnchoredEdge = (anchor: ResizeAnchor) => getAnchoredEdge(measureBlock(), anchor);
  const keepAnchoredEdge = (edge: ReturnType<typeof readAnchoredEdge>) => {
    if(!edge) return;
    // Measure the remaining shift after layout so native scroll anchoring, where enabled, is taken into account.
    const moved = element.getBoundingClientRect().bottom - edge.bottom;
    if(Math.abs(moved) >= .5) edge.scrollable.setScrollPositionSilently(edge.scrollable.scrollPosition + moved);
  };
  let anchoredEdge: ReturnType<typeof readAnchoredEdge>;

  const prepare = async(): Promise<Preparation> => {
    const runtime = await loadWidgetRuntime();
    const transport = resolveWidgetTransport(untrack(widgetTransport));
    const [storage, engine] = await Promise.all([props.storage?.load(), runtime.prepare(transport)]);
    return {runtime, storage, transport, engine};
  };

  const createFrame = () => {
    const div = document.createElement('div');
    div.className = styles.Frame;
    return div;
  };

  const createHost = (
    {runtime, storage, transport, engine}: Preparation,
    container: HTMLElement,
    themeFrom: HTMLElement,
    safeArea: ContentSafeArea,
    events: {onLoaded: () => void, onDead: () => void}
  ) => {
    const html = untrack(() => props.html);
    const ref: {host?: WidgetHost} = {};
    const initialTheme = untrack(() => theme(themeFrom));
    const created = ref.host = runtime.createHost(container, html, {
      theme: initialTheme,
      contentSafeArea: safeArea,
      isProtected: untrack(isProtected),
      reducedMotion: untrack(reducedMotion),
      locale: getWidgetLocale(),
      storage,
      renderer: untrack(widgetRendererKind),
      transport,
      engine,
      visible: live.visible !== false,
      stoppedLabel: I18n.format('Widget.Stopped', true),
      data: untrack(() => props.data),
      context: props.context,
      onRequest: props.onRequest,
      onWallet: props.onWallet,
      onCopyText: props.onCopyText,
      onWatchPublicData: (on) => {
        if(ref.host === host) setWatching(on);
      },
      onBeforeResize: (_, anchor) => {
        if((ref.host === host || (!host && entered)) && !untrack(fixedHeight)) anchoredEdge = readAnchoredEdge(anchor);
      },
      onResize: (value) => {
        if(!untrack(fixedHeight)) {
          rememberWidgetHeight(widgetKey, value, props.layout?.());
          setHeight(value);
        }

        keepAnchoredEdge(anchoredEdge);
        anchoredEdge = undefined;
        props.onLayout?.(element);
      },
      onLoaded: () => events.onLoaded(),
      onDead: (reason) => {
        if(Modes.debug) console.warn('[widget] stopped:', reason);
        crashes.set(widgetKey, {html, count: untrack(crashCount) + 1});
        if(ref.host && ref.host === host) {
          endHold();
          unregisterLive?.();
          unregisterLive = undefined;
          setState('stopped');
        }

        events.onDead();
      },
      onAction: handleWidgetAction,
      onStorageCommit: (area, values) => {
        props.storage?.commit(area, values);
        // Flush background commits immediately because the tab may close before another commit.
        if(!untrack(inView) || document.hidden) props.storage?.flush();
      },
      onGestureClaim: (claim) => setWidgetClaim(element, claim),
      bubbleGestures: !preview && {rtl: I18n.getIsRTL()},
      onBubbleGesture: (taken) => {
        props.onBubbleGesture?.(taken);
        const {gesture, x, y} = taken;
        const bubble = element.closest<HTMLElement>('.bubble');
        if(gesture === 'hold') {
          releaseHold = bubble && props.chat?.selection.holdOn(bubble);
          return;
        }

        const frame = created.element;
        if(gesture !== 'menu-click' || !(frame instanceof HTMLIFrameElement)) return;
        const rect = frame.getBoundingClientRect();
        frame.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: rect.left + x, clientY: rect.top + y}));
      },
      onRelease: () => {
        if(created.element instanceof HTMLIFrameElement) endHold();
      },
      hitTestable: (x, y) => {
        const staged = next?.host === ref.host ? next : undefined;
        const unreveal = staged?.stage.reveal();
        // The inline renderer can hit-test during createHost, before there is a host reference.
        const rendered = ref.host?.element ?? container.firstElementChild as HTMLElement;
        const unreach = reachPoint(rendered, x, y, staged?.stage.mover ?? element.closest<HTMLElement>('.bubble') ?? element);
        return () => {
          unreach();
          unreveal?.();
        };
      },
      onLog: Modes.debug ? (level, text) => console.log(`[widget] ${level}:`, text) : undefined,
      onDiag: Modes.debug ? (kind, detail) => console.log(`[widget] ${kind}:`, detail) : undefined
    });
    themes.remember(created, initialTheme);
    safeAreas.remember(created, safeArea);
    protections.remember(created, untrack(isProtected));
    motions.remember(created, untrack(reducedMotion));

    const label = I18n.format('Widget.Title', true);
    const rendered = created.element;
    if(rendered instanceof HTMLIFrameElement) {
      rendered.title = label;
      // A frame moved in the DOM reloads, and comes back as an empty document the sandbox no longer talks
      // to: the chat re-inserts a bubble it repositions, the bubble is adopted into Document PiP. The
      // widget starts over in a new frame then. (A shadow root moves with its element.)
      let loads = 0;
      rendered.addEventListener('load', () => {
        if(++loads > 1 && host?.element === rendered) restart();
      });
    } else {
      rendered.setAttribute('aria-label', label);
    }

    return created;
  };

  const show = (newHost: WidgetHost, newFrame: HTMLDivElement, alive: boolean, before?: ReturnType<typeof measureBlock>) => {
    const replaced = host;
    if(frame !== newFrame) {
      const edge = replaced && !untrack(fixedHeight) ? getAnchoredEdge(before ?? measureBlock(), newHost.resizeAnchor) : undefined;
      const moved = newFrame.parentElement !== slot;
      slot.append(newFrame);
      frame?.remove();
      frame = newFrame;
      if(moved) newHost.rebind();
      keepAnchoredEdge(edge);
    }

    host = newHost;
    setWatching(newHost.watchesPublicData);
    if(replaced && replaced !== newHost) {
      endHold();
      replaced.destroy();
    }
    if(live.visible !== undefined) newHost.setVisible(live.visible);
    unregisterLive?.();
    unregisterLive = alive ? registerLiveWidget(live) : undefined;
  };

  const startInPlace = (prepared: Preparation) => {
    const before = host && !untrack(fixedHeight) ? measureBlock() : undefined;
    const newFrame = createFrame();
    slot.append(newFrame);
    // The inline engine can call onLoaded or onDead before createHost returns.
    let synchronous = true, loaded = false, died = false;
    const created = createHost(prepared, newFrame, element, measureSafeArea(), {
      onLoaded: () => {
        loaded = true;
        if(!synchronous && created === host && untrack(state) === 'starting') setState('running');
      },
      onDead: () => died = true
    });
    synchronous = false;
    setState(died ? 'stopped' : loaded ? 'running' : 'starting');
    show(created, newFrame, !died, before);
  };

  const startOffScreen = async(prepared: Preparation, current: number, superseded: Promise<void>): Promise<void> => {
    if(!entered) await bubbleComplete;
    if(disposed || current !== generation) return;
    const overlay = untrack(() => props.timeOver?.());
    const stage = (!entered && props.chat ? await stageInChat(props.chat, element, overlay, superseded) : undefined) ??
      (entered ? stageInBlock(element) : undefined);
    if(disposed || current !== generation) return stage?.dispose();
    if(!stage) {
      return new Promise<void>((resolve) => onEntered(() => {
        if(!disposed && current === generation) startOffScreen(prepared, current, superseded).then(resolve, resolve);
        else resolve();
      }));
    }

    const newFrame = createFrame();
    stage.container.append(newFrame);
    const safeArea = stage.overlay ? measureContentSafeArea(stage.container, stage.overlay, I18n.getIsRTL()) :
      entered ? measureSafeArea() : NO_CONTENT_SAFE_AREA;
    return new Promise<void>((resolve) => {
      let alive = true, placing = false;
      const take = () => {
        resolve();
        if(placing || disposed || current !== generation || next?.frame !== newFrame) return;
        placing = true;
        onEntered(() => {
          if(disposed || current !== generation || next?.frame !== newFrame) return;
          next = undefined;
          setState(alive ? 'running' : 'stopped');
          show(created, newFrame, alive);
          stage.dispose();
        });
      };
      const created = createHost(prepared, newFrame, stage.container, safeArea, {
        onLoaded: () => {
          if(next?.frame === newFrame) next.loaded = true;
          take();
        },
        onDead: () => {
          alive = false;
          take();
        }
      });
      dropNext();
      next = {host: created, frame: newFrame, stage, loaded: false};
      onEntered(() => {
        if(next?.frame === newFrame && !next.loaded && !host && untrack(state) === 'idle') setState('starting');
      });
    });
  };

  const unmount = () => {
    endRun();
    endHold();
    unregisterLive?.();
    unregisterLive = undefined;
    host?.destroy();
    host = undefined;
    dropNext();
    props.storage?.flush();
  };

  // A destroyed host may never report its first draw. Resolve the superseded start so the bubble can finish mounting.
  let starting: Promise<void>, supersede: () => void;
  const start = (): Promise<void> => {
    const current = ++generation;
    supersede?.();
    const superseded = new Promise<void>((resolve) => supersede = resolve);
    return starting = Promise.race([superseded, prepare().then((prepared) => {
      if(disposed || current !== generation) return;
      if(prepared.transport === 'worker') return startOffScreen(prepared, current, superseded);
      onEntered(() => {
        if(!disposed && current === generation) startInPlace(prepared);
      });
    }, (err) => {
      if(disposed || current !== generation) return;
      console.error('[widget] failed to load the sandbox', err);
      setState('failed');
    })]);
  };

  const restart = () => {
    props.storage?.flush();
    start();
  };

  let stopWaiting: () => void;
  const startWaiting = () => {
    stopWaiting?.();
    stopWaiting = undefined;
    if(disposed || untrack(state) !== 'waiting') return;
    setState('starting');
    start();
  };

  const wait = () => {
    setState('waiting');
    onEntered(() => {
      if(disposed || untrack(state) !== 'waiting') return;
      stopWaiting = whenNear(element, (props.scrollable ?? props.chat?.bubbles?.scrollable)?.container, startWaiting);
    });
  };
  let stopWatchingSight: () => void;

  if(supported && crashCount() >= MAX_CRASHES) {
    setState('crashed');
    markComplete();
  } else if(supported) {
    if(untrack(() => props.lazy)) {
      markComplete();
      wait();
    } else if(props.loadPromises) {
      start();
      let release: () => void;
      const released = new Promise<void>((resolve) => release = resolve);
      // Release the chat's wait if nearby widgets resize and push this bubble out of view before it finishes drawing.
      stopWatchingSight = untrack(() => props.whenOutOfSight)?.(() => {
        stopWatchingSight = undefined;
        if(disposed || entered || next?.loaded) return;
        ++generation;
        supersede?.();
        dropNext();
        wait();
        release();
      });
      const untilStarted = (): Promise<void> => {
        const current = starting;
        return current.then(() => current === starting ? undefined : untilStarted());
      };
      props.loadPromises.push(startWhenAwaited(() => {
        markComplete();
        return Promise.race([untilStarted(), released]).then(noop, noop);
      }));
    } else {
      markComplete();
      start();
    }
  } else {
    markComplete();
  }

  createEffect(() => element.toggleAttribute(WIDGET_ATTRIBUTE, ownsInput()));

  createEffect(on(() => props.data, (data) => {
    host?.setData(data);
    next?.host.setData(data);
  }, {defer: true}));

  createEffect(on(isProtected, (value) => {
    host && protections.send(host, value);
    next && protections.send(next.host, value);
  }, {defer: true}));
  createEffect(on(reducedMotion, (value) => {
    host && motions.send(host, value);
    next && motions.send(next.host, value);
  }, {defer: true}));

  createEffect(on(I18n.isRTL, (rtl) => {
    // The document direction is applied after the language signal. Measure the time's corner after that update.
    queueMicrotask(updateSafeArea);
    if(preview) return;
    host?.setBubbleGestures({rtl});
    next?.host.setBubbleGestures({rtl});
  }, {defer: true}));

  let timeObserver: ResizeObserver;
  onEntered(() => {
    const time = untrack(() => props.timeOver?.());
    if(!time || disposed) return;
    timeObserver = new (element.ownerDocument.defaultView ?? window).ResizeObserver(updateSafeArea);
    timeObserver.observe(time);
  });

  const publicData = untrack(() => props.publicData);
  if(publicData && supported) {
    const carrier = trackWidgetCarrier(publicData.widgetId, publicData);
    createEffect(() => carrier.setActive(watching() && inView() && state() === 'running'));
    onCleanup(() => carrier.dispose());
  }

  // messages being selected: a press selects the message, never the widget's (tdesktop gives it no input then) — the
  // bubble turns presses off its attachment, which an element of the widget with a `pointer-events` of its own takes back
  const selection = props.chat?.selection;
  if(selection) {
    const onSelecting = (selecting: boolean) => element.inert = selecting;
    onMount(() => onSelecting(selection.isSelecting));
    selection.addEventListener('toggle', onSelecting);
    onCleanup(() => selection.removeEventListener('toggle', onSelecting));
  }

  onMount(() => {
    if(!supported) return;
    const group = props.chat?.animationGroup || '';
    animationIntersector.addAnimation({
      animation: playback,
      group,
      observeElement: element,
      controlled: true,
      type: 'widget'
    });
    if(animationIntersector.isGroupHeld(group)) playback.pause();
  });

  createEffect(on(inView, (visible) => {
    if(!visible) return;
    if(state() === 'waiting') startWaiting();
    else if(state() === 'parked' || (state() === 'stopped' && crashCount() < MAX_CRASHES)) restart();
  }, {defer: true}));

  createEffect(on(() => props.html, () => {
    if(state() !== 'waiting' && (state() !== 'idle' || generation)) restart();
  }, {defer: true}));

  createEffect(on([widgetRendererKind, widgetTransport, widgetSuspend, widgetEngineCount], () => {
    if(host) restart();
  }, {defer: true}));

  const applyThemes = () => {
    clearTimeout(themeFallback);
    if(host) applyTheme(host);
    if(next) applyTheme(next.host, next.stage.container);
  };
  // In a chat its colours come a moment after `theme_changed`, once it has painted its wallpaper (watchChatTheme):
  // the widget gets the theme then, in one change — not the new scheme with the old colours first. It gets it
  // anyway after CHAT_THEME_WAIT_MS, for a chat whose colours stay.
  let unwatchChatTheme: () => void, themeFallback: number;
  const onThemeChanged = () => {
    if(!unwatchChatTheme) return applyThemes();
    clearTimeout(themeFallback);
    themeFallback = window.setTimeout(applyThemes, CHAT_THEME_WAIT_MS);
  };
  rootScope.addEventListener('theme_changed', onThemeChanged);
  // * a chat's, from the start: a chat put on another peer applies that peer's colours as its bubbles go in
  // * (Chat.revealPreparedBackground), after a widget started for one of them has read the colours of the peer before
  const chatContainer = props.chat?.container;
  if(chatContainer) unwatchChatTheme = watchChatTheme(chatContainer, applyThemes);
  else onEntered(() => unwatchChatTheme = watchChatTheme(element, applyThemes));
  const onSettingsUpdated = ({key}: {key: string}) => {
    if(key === 'settings.messagesTextSize') applyThemes();
  };
  rootScope.addEventListener('settings_updated', onSettingsUpdated);

  onCleanup(() => {
    disposed = true;
    supersede?.();
    stopWaiting?.();
    stopWatchingSight?.();
    slot.onConnect = undefined;
    whenEntered.length = 0;
    rootScope.removeEventListener('theme_changed', onThemeChanged);
    rootScope.removeEventListener('settings_updated', onSettingsUpdated);
    unwatchChatTheme?.();
    timeObserver?.disconnect();
    clearTimeout(themeFallback);
    animationIntersector.removeAnimationByPlayer(playback);
    unmount();
  });

  return (
    <div
      ref={element}
      class={classNames(
        styles.Widget,
        fixedHeight() && styles.IsFixedHeight,
        !fixedHeight() && showsPlaceholder() && styles.IsWaiting,
        state() === 'starting' && styles.IsStarting,
        props.class
      )}
      aria-busy={state() === 'starting' ? 'true' : undefined}
      style={{
        'width': props.width ? `min(100%, ${Math.max(props.width, WIDGET_MIN_WIDTH)}px)` : undefined,
        'height': fixedHeight() ? fixedHeight() + 'px' : undefined,
        '--widget-height': height() ? height() + 'px' : undefined
      }}
    >
      {slot}
      <Show when={showsPlaceholder()}>
        <div class={styles.Placeholder}>
          <Show when={state() === 'starting'}>
            <PreloaderTsx class={styles.Preloader} />
          </Show>
          <Show when={!supported || state() === 'crashed' || state() === 'failed'}>
            <IconTsx icon="apps" class={styles.PlaceholderIcon} />
            <div class={styles.PlaceholderTitle}>{i18n('Widget.Title')}</div>
            <div class={styles.PlaceholderText}>
              {i18n(!supported ? 'Widget.Unsupported' : state() === 'crashed' ? 'Widget.Stopped' : 'Widget.Failed')}
            </div>
            <Show when={supported && state() === 'failed'}>
              {/* a native button with the a11y layer only: without it, one that takes the focus would hand Enter on to
                the chat's input (passEventToInput), which sends the draft */}
              <A11yButton
                ripple
                class={classNames(...getPageButtonClasses('primary'), 'rp-overflow', styles.Button)}
                onClick={restart}
              >
                {i18n('Widget.Restart')}
              </A11yButton>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
}
