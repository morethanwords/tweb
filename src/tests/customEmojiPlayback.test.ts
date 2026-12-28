// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import StickerType from '@config/stickerType';
import {getMiddleware} from '@helpers/middleware';
import deferredPromise from '@helpers/cancellablePromise';
import {makeMediaSize} from '@helpers/mediaSize';
import {appendFrame, moveAppWith} from '@/tests/helpers/appWindowFrame';
import {drawnByHand} from '@/tests/helpers/animationFrames';
import {resetDocumentVisibility, setDocumentVisibility} from '@/tests/helpers/documentVisibility';
import {ManualIntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import {emitResize} from '@/tests/mocks/resizeObserver';
import makeAnimatedCustomEmoji from '@/tests/mocks/customEmojiDocument';
import {compositor, invokeCompositorVoid as send} from '@/tests/mocks/customEmojiRenderer';
import type LottiePlayer from '@lib/lottie/lottiePlayer';
import type {AnimationItemGroup} from '@components/animationIntersector';

let player: LottiePlayer;
const canvasSize = {width: 50, height: 30};
const wrap = vi.fn();
const rendering = vi.hoisted(() => ({offscreen: true}));
vi.mock('@lib/lottie/shouldRenderOffscreen', () => ({get default() { return rendering.offscreen; }}));
vi.mock('@components/wrappers/sticker', () => ({default: wrap}));
vi.mock('@helpers/listenMessagePort', () => ({default: vi.fn()}));
vi.mock('@environment/userAgent', async(importOriginal) => ({
  ...await importOriginal<typeof import('@environment/userAgent')>(), IS_CHROMIUM: true
}));
vi.mock('@environment/videoSupport', () => ({IS_WEBM_SUPPORTED: true}));

let Renderer: typeof import('@lib/customEmoji/renderer').CustomEmojiRendererElement;
let Emoji: typeof import('@lib/customEmoji/element').default;
let intersector: typeof import('@components/animationIntersector').default;
let observe: typeof ManualIntersectionObserverMock.deliver;
let idle: typeof import('@helpers/idleController').default;
let owner: ReturnType<typeof getMiddleware>;

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', ManualIntersectionObserverMock);
  vi.stubGlobal('ImageData', class {});
  intersector = (await import('@components/animationIntersector')).default;
  observe = ManualIntersectionObserverMock.deliver;
  idle = (await import('@helpers/idleController')).default;
  Renderer = (await import('@lib/customEmoji/renderer')).CustomEmojiRendererElement;
  Emoji = (await import('@lib/customEmoji/element')).default;
  const {default: rootScope} = await import('@lib/rootScope');
  rootScope.managers = {appEmojiManager: {
    getCachedCustomEmojiDocuments: async(ids: string[]) => ids.map((id) => makeAnimatedCustomEmoji(id,
      id === '2' ? {sticker: StickerType.WebM, mime_type: 'video/webm'} : undefined))
  }} as any;
  HTMLCanvasElement.prototype.transferControlToOffscreen = vi.fn(() => ({} as OffscreenCanvas));
});

beforeEach(async() => {
  const {default: Player} = await import('@lib/lottie/lottiePlayer');
  player = Object.assign(Object.create(Player.prototype), {
    reqId: 1, offscreen: 'emoji', renderedFirstFrame: true, paused: true,
    play() { this.paused = false; },
    pause() { this.paused = true; },
    remove: vi.fn()
  });
  wrap.mockResolvedValue({load: async() => player});
  idle.isIdle = false;
  owner = getMiddleware();
  vi.useFakeTimers();
});

afterEach(async() => {
  owner.destroy();
  document.body.replaceChildren();
  await vi.advanceTimersByTimeAsync(1100);
  resetDocumentVisibility();
  vi.restoreAllMocks();
  vi.useRealTimers();
  send.mockReset();
});

async function mount(isSelectable = false, animationGroup: AnimationItemGroup = 'EMOJI', docId = '1') {
  const row = document.createElement('div');
  row.className = 'scrollable';
  const renderer = Renderer.create({customEmojiSize: makeMediaSize(20, 20), middleware: owner.get(), isSelectable, animationGroup});
  row.append(renderer);
  document.body.append(row);
  vi.spyOn(renderer, 'hasLayout').mockReturnValue(true);
  const addCopy = async(left: number) => {
    const emoji = Emoji.create(docId);
    if(isSelectable) emoji.placeholder = document.createElement('img');
    const target = emoji.placeholder ?? emoji;
    row.append(target);
    const rect = vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, 0, 20, 20));
    await renderer.add({addCustomEmojis: new Map([[docId, new Set([emoji])]]), lazyLoadQueue: false});
    await vi.advanceTimersByTimeAsync(0);
    const intersect = (isIntersecting: boolean) => observe([{target, isIntersecting}]);
    return {emoji, intersect, rect};
  };
  const first = await addCopy(5);
  const ticks = vi.spyOn(renderer, 'checkForAnyFrame');
  return {renderer, row, ...first, ticks, addCopy};
}

function expectOffsets(offsets: number[]) {
  expect(send).toHaveBeenCalledWith('setOffsets', {batch: [{
    rendererId: expect.any(Number), groups: [{groupId: '1', offsets}]
  }]});
}

async function captureDraws() {
  await import('@lib/customEmoji/compositor.worker');
  send.mockImplementation(compositor.dispatchEvent.bind(compositor));
  const draw = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function(this: HTMLCanvasElement) {
    const canvas = this;
    return {
      globalAlpha: 1,
      drawImage(this: CanvasRenderingContext2D, ...args: any[]) { draw(canvas, this.globalAlpha, ...args); },
      clearRect: vi.fn()
    } as any;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'transferControlToOffscreen').mockImplementation(function(this: HTMLCanvasElement) {
    return Object.assign(this, canvasSize) as unknown as OffscreenCanvas;
  });
  return draw;
}

// Run the actual compositor in-process. The decode port and the renderer can reach it in either order.
async function loadAfterBlur(selectable: boolean, frameFirst: boolean) {
  const {default: Player} = await import('@lib/lottie/lottiePlayer');
  const draw = await captureDraws();
  const port = {} as MessagePort;
  compositor.dispatchEvent('decodePort', {workerId: 0}, null as unknown as MessageEventSource, new MessageEvent('message', {ports: [port]}));
  const ready = deferredPromise<LottiePlayer>();
  wrap.mockImplementationOnce(async({play, group, width, height, compositorDelivery}) => {
    const container = document.createElement('div');
    player = new Player({
      el: [container],
      options: {container, animationData: new Blob(), autoplay: play, group, width, height, sync: true, compositorDelivery}
    });
    return {load: () => ready};
  });
  const place = await mount(selectable);
  place.renderer.setDimensionsFromRect(canvasSize);
  const frame = Object.assign(document.createElement('canvas'), {width: 20, height: 20});
  const deliver = () => port.onmessage!(new MessageEvent('message', {data: {reqId: player.reqId, frame}}));
  const request = vi.spyOn(player, 'requestFrame').mockImplementation((frameNo) => {
    queueMicrotask(() => {
      if(!selectable) deliver();
      player.renderFrame(frame, frameNo);
    });
  });
  const worker = vi.spyOn(player, 'sendQueryVoid').mockImplementation(() => {});
  vi.spyOn(player, 'sendQuery').mockResolvedValue(undefined);
  idle.isIdle = true;
  if(frameFirst) await player.onLoad(60, 30);
  expect(place.emoji.player).toBeUndefined();
  ready.resolve(player);
  await vi.advanceTimersByTimeAsync(0);
  place.intersect(true);
  if(!frameFirst) await player.onLoad(60, 30);
  await vi.advanceTimersByTimeAsync(50);
  return {...place, draw, request, worker, deliver, source: selectable ? player.canvas[0] : frame};
}

describe('shared emoji clock', () => {
  it('trims empty space without moving a still or clipping a copy added at the far edge', async() => {
    const {renderer, draw, source, addCopy, row} = await loadAfterBlur(false, true);
    const {canvas} = renderer;
    row.dir = 'rtl';
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 400));
    renderer.setDimensionsFromRect({width: 640, height: 400});
    draw.mockClear();
    await addCopy(25);
    await vi.advanceTimersByTimeAsync(50);
    expect(canvas.width * canvas.height).toBeLessThan(640 * 400);
    expect(draw).toHaveBeenCalledWith(canvas, 1, source, 5, 0, 20, 20);
    const {rect} = await addCopy(620);
    rect.mockReturnValue(new DOMRect(620, 380, 20, 20));
    await vi.advanceTimersByTimeAsync(50);
    expect(draw).toHaveBeenCalledWith(canvas, 1, source, 620, 380, 20, 20);
    expect([canvas.width, canvas.height]).toEqual([640, 400]);
    expect(player.paused).toBe(true);
  });

  for(const selectable of [true, false]) {
    it.each(['blurred', 'locked'])(`draws a new shared WebM copy once while %s (${selectable ? 'editor' : 'compositor'})`, async(state) => {
      const draw = await captureDraws();
      vi.stubGlobal('VideoFrame', class {
        displayWidth = 20;
        displayHeight = 20;
        constructor(public video: HTMLVideoElement) {}
      });
      HTMLVideoElement.prototype.requestVideoFrameCallback = vi.fn(() => 1);
      HTMLVideoElement.prototype.cancelVideoFrameCallback = vi.fn();
      vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
      vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
      const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
      const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
      wrap.mockImplementation(async({syncedVideo}) => ({load: async() => [await syncedVideo('blob:emoji')]}));
      const {renderer, emoji, intersect, ticks, addCopy} = await mount(selectable, 'EMOJI', '2');
      renderer.setDimensionsFromRect(canvasSize);
      intersect(true);
      await vi.advanceTimersByTimeAsync(500);
      const video = emoji.player as HTMLVideoElement;
      const source = selectable ? video : expect.objectContaining({video});
      expect(draw).toHaveBeenCalledWith(renderer.canvas, 1, source, 5, 0, 20, 20);
      if(state === 'locked') {
        intersector.lockIntersectionGroup('EMOJI');
        intersector.checkAnimations(true, 'EMOJI');
      } else {
        idle.isIdle = true;
      }
      await vi.advanceTimersByTimeAsync(50);
      play.mockClear();
      draw.mockClear();
      send.mockClear();
      ticks.mockClear();
      let copy: Awaited<ReturnType<typeof addCopy>>;
      try {
        copy = await addCopy(25);
        await vi.advanceTimersByTimeAsync(1500);
        expect(draw).toHaveBeenCalledWith(renderer.canvas, 1, source, 25, 0, 20, 20);
        expect(draw).toHaveBeenCalledWith(renderer.canvas, 1, source, 5, 0, 20, 20);
        expect(draw).toHaveBeenCalledTimes(2);
        expect(ticks).toHaveBeenCalledOnce();
        expect(play).not.toHaveBeenCalled();
        expect(video.requestVideoFrameCallback).toHaveBeenCalledTimes(selectable ? 0 : 1);
        expect(send.mock.calls.map(([method]) => method)).toEqual(selectable ? [] : ['setOffsets']);
      } finally {
        if(state === 'locked') intersector.unlockIntersectionGroup('EMOJI');
        idle.isIdle = false;
      }
      intersect(true);
      copy.intersect(true);
      await vi.advanceTimersByTimeAsync(100);
      expect(play).toHaveBeenCalled();
      if(selectable) expect(ticks.mock.calls.length).toBeGreaterThan(4);
      else expect(ticks.mock.calls.length).toBeLessThan(4);
      expect(send.mock.calls.filter(([method]) => method === 'setOffsets')).toHaveLength(selectable ? 0 : 1);
      pause.mockClear();
      emoji.clear();
      expect(pause).not.toHaveBeenCalled();
      expect(video.cancelVideoFrameCallback).not.toHaveBeenCalled();
      owner.destroy();
      expect(pause).toHaveBeenCalledOnce();
      expect(video.cancelVideoFrameCallback).toHaveBeenCalledTimes(selectable ? 0 : 1);
      await vi.advanceTimersByTimeAsync(1100);
      expect(video.getAttribute('src')).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each([true, false])(`shows a still after blur (${selectable ? 'editor' : 'compositor'}, frame before attachment: %s)`, async(frameFirst) => {
      const {renderer, emoji, ticks, draw, source, request, worker} = await loadAfterBlur(selectable, frameFirst);
      expect(emoji.paused).toBe(true);
      expect(player.paused).toBe(true);
      expect(worker).not.toHaveBeenCalledWith('playFreeRun', expect.anything());
      expect(request).toHaveBeenCalledTimes(!selectable && frameFirst ? 2 : 1);
      expect(draw).toHaveBeenCalledWith(renderer.canvas, 1, source, 5, 0, 20, 20);
      draw.mockClear();
      ticks.mockClear();
      request.mockClear();
      send.mockClear();
      await vi.advanceTimersByTimeAsync(1500);
      expect(ticks).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      expect(draw).not.toHaveBeenCalled();
      idle.isIdle = false;
      expect(player.paused).toBe(false);
      await Promise.resolve();
      vi.advanceTimersToNextFrame();
      expect(ticks).toHaveBeenCalled();
      if(selectable) expect(request).toHaveBeenCalledWith(1);
      else expect(worker).toHaveBeenCalledWith('playFreeRun', expect.anything());
    });

    it(`holds the picture while another group plays the same player (${selectable ? 'editor' : 'compositor'})`, async() => {
      const {renderer, draw, deliver} = await loadAfterBlur(selectable, false);
      intersector.setOverrideIdleGroup('chat', true);
      try {
        const active = await mount(selectable, 'chat');
        active.intersect(true);
        const pause = vi.spyOn(player, 'pause');
        const locked = await mount(selectable);
        locked.intersect(true);
        draw.mockClear();
        await vi.advanceTimersByTimeAsync(100);
        if(!selectable) deliver();
        await vi.advanceTimersByTimeAsync(100);
        expect(pause).not.toHaveBeenCalled();
        expect(player.paused).toBe(false);
        expect(draw.mock.calls.filter(([canvas]) => canvas === locked.renderer.canvas)).toHaveLength(1);
        expect(draw.mock.calls.some(([canvas]) => canvas === renderer.canvas)).toBe(false);
      } finally {
        intersector.setOverrideIdleGroup('chat', false);
      }
    });
  }

  it('draws a second copy in a locked group without starting playback ahead of the observer', async() => {
    const {row, renderer, draw, source, request, addCopy} = await loadAfterBlur(false, true);
    intersector.lockIntersectionGroup('EMOJI');
    try {
      idle.isIdle = false;
      row.dir = 'rtl';
      request.mockClear();
      await addCopy(25);
      await vi.advanceTimersByTimeAsync(100);
      expect(draw).toHaveBeenCalledWith(renderer.canvas, 1, source, 25, 0, 20, 20);
      expect(request).not.toHaveBeenCalled();
      expect(player.paused).toBe(true);
    } finally {
      intersector.unlockIntersectionGroup('EMOJI');
    }
  });

  it('keeps a held group paused when a copy that was in view is moved', async() => {
    const {row, emoji, intersect} = await mount();
    intersect(true);
    await vi.advanceTimersByTimeAsync(50);
    expect(player.paused).toBe(false);
    intersector.lockIntersectionGroup('EMOJI');
    try {
      intersector.checkAnimations(true, 'EMOJI');
      expect(player.paused).toBe(true);
      row.append(emoji);
      await vi.advanceTimersByTimeAsync(50);
      expect(player.paused).toBe(true);
    } finally {
      intersector.unlockIntersectionGroup('EMOJI');
    }
  });

  it('keeps a copy paused under an overlay when it is moved', async() => {
    const {row, emoji, intersect} = await mount();
    intersect(true);
    await vi.advanceTimersByTimeAsync(50);
    expect(player.paused).toBe(false);
    intersector.checkAnimations2(true);
    expect(player.paused).toBe(true);
    row.prepend(emoji);
    await vi.advanceTimersByTimeAsync(50);
    expect(player.paused).toBe(true);
    intersector.checkAnimations2(false);
    expect(player.paused).toBe(false);
  });

  // Safari's path: the still's frame comes before the first resize report, and taking a size, the first or a later one, wipes the canvas. It
  // is drawn again by the next frame's still pass, not in the resize report. Emoji about to play are left to their ticks, which fade them in.
  it.each([true, false])('draws a page canvas\'s still again when a size wipes it (held: %s)', async(held) => {
    const draw = await captureDraws();
    player.canvas = [Object.assign(document.createElement('canvas'), {width: 20, height: 20})];
    idle.isIdle = held;
    rendering.offscreen = false;
    let place: Awaited<ReturnType<typeof mount>>;
    try {
      place = await mount();
    } finally {
      rendering.offscreen = true;
    }

    const {renderer} = place;
    const drawnOnPage = () => draw.mock.calls.filter(([canvas]) => canvas === renderer.canvas).length;
    vi.advanceTimersToNextFrame();
    expect(renderer.isDimensionsSet).toBeFalsy();
    expect(drawnOnPage()).toBe(held ? 1 : 0);
    emitResize(renderer, {contentRect: canvasSize});
    expect(renderer.isDimensionsSet).toBe(true);
    expect(drawnOnPage()).toBe(held ? 1 : 0);
    vi.advanceTimersToNextFrame();
    expect(drawnOnPage()).toBe(held ? 2 : 0);
    emitResize(renderer, {contentRect: {width: 60, height: 30}});
    expect(renderer.canvas.width).toBe(60 * renderer.canvas.dpr!);
    vi.advanceTimersToNextFrame();
    expect(drawnOnPage()).toBe(held ? 3 : 0);
    expect(player.paused).toBe(true);
    if(held) return;
    place.intersect(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(player.paused).toBe(false);
    expect(drawnOnPage()).toBeGreaterThan(0);
  });

  it('clears a held page canvas when the copy in view is taken off and the one left is out of view', async() => {
    const draw = await captureDraws();
    player.canvas = [Object.assign(document.createElement('canvas'), {width: 20, height: 20})];
    idle.isIdle = true;
    rendering.offscreen = false;
    let place: Awaited<ReturnType<typeof mount>>;
    try {
      place = await mount();
    } finally {
      rendering.offscreen = true;
    }

    const {renderer, row, emoji, addCopy} = place;
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 400));
    emitResize(renderer, {contentRect: canvasSize});
    const far = await addCopy(5);
    far.rect.mockReturnValue(new DOMRect(5, 1000, 20, 20));
    await vi.advanceTimersByTimeAsync(100);
    expect(draw.mock.calls.some(([canvas]) => canvas === renderer.canvas)).toBe(true);
    const clearRect = vi.spyOn(renderer.context, 'clearRect');
    draw.mockClear();
    emoji.clear();
    await vi.advanceTimersByTimeAsync(100);
    expect(clearRect).toHaveBeenCalled();
    expect(draw).not.toHaveBeenCalled();
    expect(player.paused).toBe(true);
  });

  it('draws nothing more on a page canvas from a player removed for a failure', async() => {
    const draw = await captureDraws();
    player.canvas = [Object.assign(document.createElement('canvas'), {width: 20, height: 20})];
    rendering.offscreen = false;
    let place: Awaited<ReturnType<typeof mount>>;
    try {
      place = await mount();
    } finally {
      rendering.offscreen = true;
    }

    const {renderer, intersect} = place;
    const drawnOnPage = () => draw.mock.calls.filter(([canvas]) => canvas === renderer.canvas).length;
    emitResize(renderer, {contentRect: canvasSize});
    intersect(true);
    await vi.advanceTimersByTimeAsync(150);
    expect(drawnOnPage()).toBeGreaterThan(0);
    player.destroyed = true;
    draw.mockClear();
    await vi.advanceTimersByTimeAsync(150);
    expect(drawnOnPage()).toBe(0);
  });

  // The compositor by itself, as a tall message's canvases reach it: a canvas per band, the frames over the decode port.
  async function compositorWithGroup(tiles?: {top: number, width: number, height: number, canvas?: OffscreenCanvas}[]) {
    const draw = await captureDraws();
    const port = {} as MessagePort;
    compositor.dispatchEvent('decodePort', {workerId: 1}, null as unknown as MessageEventSource, new MessageEvent('message', {ports: [port]}));
    const rendererId = 9001, playerReqId = 7001;
    const canvas = Object.assign(document.createElement('canvas'), canvasSize);
    compositor.dispatchEvent('attachRenderer', {rendererId, canvas: canvas as unknown as OffscreenCanvas, dpr: 1, fadeEnabled: false});
    if(tiles) compositor.dispatchEvent('resizeRenderer', {rendererId, ...canvasSize, tiles});
    compositor.dispatchEvent('attachGroup', {rendererId, groupId: 'test', playerReqId, textColored: false, skipFade: true});
    compositor.dispatchEvent('setOffsets', {batch: [{rendererId, groups: [{groupId: 'test', offsets: [0, 5, 20]}]}]});
    const painted: DocId[] = [];
    const onPainted = ({groupId}: {groupId: DocId}) => {
      painted.push(groupId);
    };
    compositor.addEventListener('groupPainted', onPainted);
    const sendFrame = () => {
      const frame = Object.assign(document.createElement('canvas'), {width: 20, height: 20});
      port.onmessage!(new MessageEvent('message', {data: {reqId: playerReqId, frame}}));
      return frame;
    };
    const suspend = (suspended: boolean) => compositor.dispatchEvent('suspendRenderer', {rendererId, suspended});
    const end = () => {
      compositor.removeEventListener('groupPainted', onPainted);
      compositor.dispatchEvent('detachRenderer', {rendererId});
    };
    return {draw, canvas, rendererId, painted, sendFrame, suspend, end};
  }

  it('leaves a held compositor canvas and its placeholders alone when a first frame comes late', async() => {
    const {draw, painted, sendFrame, suspend, end} = await compositorWithGroup();
    try {
      suspend(true);
      sendFrame();
      await vi.advanceTimersByTimeAsync(300);
      expect(painted).toEqual([]);
      expect(draw).not.toHaveBeenCalled();
      suspend(false);
      await vi.advanceTimersByTimeAsync(100);
      expect(painted).toEqual(['test']);
    } finally {
      end();
    }
  });

  it('leaves the other bands of a held compositor canvas as they are when a band comes near', async() => {
    const far = Object.assign(document.createElement('canvas'), {width: 1, height: 1});
    const near = {top: 0, ...canvasSize};
    const {draw, canvas, rendererId, sendFrame, suspend, end} = await compositorWithGroup([near, {top: 30, width: 1, height: 1, canvas: far as unknown as OffscreenCanvas}]);
    try {
      const red = sendFrame();
      await vi.advanceTimersByTimeAsync(100);
      expect(draw).toHaveBeenCalledWith(canvas, 1, red, 5, 0, 20, 20);
      suspend(true);
      sendFrame();
      await vi.advanceTimersByTimeAsync(300);
      draw.mockClear();
      compositor.dispatchEvent('resizeRenderer', {rendererId, width: 50, height: 60, tiles: [near, {top: 30, ...canvasSize}]});
      await vi.advanceTimersByTimeAsync(300);
      expect([far.width, far.height]).toEqual([50, 30]);
      expect(draw.mock.calls.filter(([drawn]) => drawn === canvas)).toEqual([]);
    } finally {
      end();
    }
  });

  it('fades in an emoji a page canvas is made to draw before the observer has spoken for it', async() => {
    const draw = await captureDraws();
    player.canvas = [Object.assign(document.createElement('canvas'), {width: 20, height: 20})];
    rendering.offscreen = false;
    const {default: liteMode} = await import('@helpers/liteMode');
    vi.spyOn(liteMode, 'isAvailable').mockReturnValue(true);
    let place: Awaited<ReturnType<typeof mount>>;
    try {
      place = await mount();
    } finally {
      rendering.offscreen = true;
    }

    const {renderer, emoji} = place;
    emoji.append(document.createElement('span'));
    emitResize(renderer, {contentRect: canvasSize});
    expect(emoji.paused).toBe(true);
    draw.mockClear();
    renderer.forceRender();
    const drawn = draw.mock.calls.filter(([canvas]) => canvas === renderer.canvas);
    expect(drawn).toHaveLength(1);
    expect(drawn[0][1]).toBeLessThan(1);
    expect(emoji.childNodes.length).toBe(1);
  });

  it.each([true, false])('takes an emoji whose wrapper is removed off a canvas that stays (compositor: %s)', async(offscreen) => {
    const draw = await captureDraws();
    player.canvas = [Object.assign(document.createElement('canvas'), {width: 20, height: 20})];
    rendering.offscreen = offscreen;
    let place: Awaited<ReturnType<typeof mount>>;
    try {
      place = await mount();
    } finally {
      rendering.offscreen = true;
    }

    const {renderer, row, emoji, intersect, rect} = place;
    const wrapper = document.createElement('span');
    row.append(wrapper);
    wrapper.append(emoji);
    // * away from the corner, where a detached element's empty box is
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 640, 400));
    rect.mockReturnValue(new DOMRect(105, 100, 20, 20));
    emitResize(renderer, {contentRect: {width: 640, height: 400}});
    intersect(true);
    await vi.advanceTimersByTimeAsync(150);
    expect(player.paused).toBe(false);
    const offsets = () => send.mock.calls.filter(([method]) => method === 'setOffsets').map(([, {batch}]) => batch[0].groups[0].offsets);
    if(offscreen) expect(offsets()).toContainEqual([100, 105, 20]);
    else expect(draw.mock.calls.some(([canvas]) => canvas === renderer.canvas)).toBe(true);
    const clearRect = offscreen ? undefined : vi.spyOn(renderer.context, 'clearRect');
    send.mockClear();
    draw.mockClear();
    rect.mockReturnValue(new DOMRect());
    wrapper.remove();
    await vi.advanceTimersByTimeAsync(150);
    expect(player.paused).toBe(true);
    if(offscreen) expect(offsets()).toEqual([[]]);
    else expect(clearRect).toHaveBeenCalled();
    expect(draw).not.toHaveBeenCalled();
  });

  it('clears an emoji taken off a held compositor canvas', async() => {
    const {renderer, emoji, draw} = await loadAfterBlur(false, true);
    expect(draw.mock.calls.some(([canvas]) => canvas === renderer.canvas)).toBe(true);
    const getContext = vi.mocked(HTMLCanvasElement.prototype.getContext);
    const tiles = getContext.mock.results
    .filter((_, index) => getContext.mock.contexts[index] === renderer.canvas)
    .map(({value}) => value as CanvasRenderingContext2D);
    tiles.forEach((tile) => vi.mocked(tile.clearRect).mockClear());
    draw.mockClear();
    emoji.clear();
    await vi.advanceTimersByTimeAsync(100);
    expect(tiles.some((tile) => vi.mocked(tile.clearRect).mock.calls.length)).toBe(true);
    expect(draw).not.toHaveBeenCalled();
  });

  it('draws a held compositor canvas again when it grows to a copy its old size clipped', async() => {
    const {renderer, row, draw, source, addCopy} = await loadAfterBlur(false, true);
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 400));
    await addCopy(620);
    await vi.advanceTimersByTimeAsync(100);
    expect(draw).toHaveBeenCalledWith(renderer.canvas, 1, source, 5, 0, 20, 20);
    expect(draw).not.toHaveBeenCalledWith(renderer.canvas, 1, source, 620, 0, 20, 20);
    draw.mockClear();
    renderer.setDimensionsFromRect({width: 640, height: 400});
    await vi.advanceTimersByTimeAsync(100);
    expect(draw).toHaveBeenCalledWith(renderer.canvas, 1, source, 620, 0, 20, 20);
    expect(player.paused).toBe(true);
  });

  it('draws a held compositor canvas again without a copy taken off it', async() => {
    const {renderer, draw, source, addCopy} = await loadAfterBlur(false, true);
    const copy = await addCopy(25);
    await vi.advanceTimersByTimeAsync(100);
    expect(draw).toHaveBeenCalledWith(renderer.canvas, 1, source, 25, 0, 20, 20);
    draw.mockClear();
    copy.emoji.clear();
    await vi.advanceTimersByTimeAsync(100);
    expect(draw).toHaveBeenCalledWith(renderer.canvas, 1, source, 5, 0, 20, 20);
    expect(draw).not.toHaveBeenCalledWith(renderer.canvas, 1, source, 25, 0, 20, 20);
    expect(player.paused).toBe(true);
  });

  it('sleeps outside the viewport and on blur, then measures the new position on the first frame back', async() => {
    const {intersect, ticks, rect} = await mount();
    const countTicks = async() => {
      ticks.mockClear();
      await vi.advanceTimersByTimeAsync(1050);
      return ticks.mock.calls.length;
    };
    intersect(false);
    const outside = await countTicks();
    intersect(true);
    await vi.advanceTimersByTimeAsync(50);
    const playing = await countTicks();
    idle.isIdle = true;
    await vi.advanceTimersByTimeAsync(50);
    expect(send).toHaveBeenCalledWith('suspendRenderer', expect.objectContaining({suspended: true}), undefined);
    expect(send.mock.calls.some(([method]) => method === 'clearRenderer')).toBe(false);
    rect.mockReturnValue(new DOMRect(25, 0, 20, 20));
    window.dispatchEvent(new Event('resize'));
    const blurred = await countTicks();
    send.mockClear();
    idle.isIdle = false;
    await Promise.resolve();
    vi.advanceTimersToNextFrame();
    expect(send).toHaveBeenCalledWith('suspendRenderer', expect.objectContaining({suspended: false}), undefined);
    expectOffsets([0, 25, 20]);
    const resumed = await countTicks();
    expect({outside, blurred}).toEqual({outside: 0, blurred: 0});
    expect(playing).toBe(1);
    expect(resumed).toBe(1);
  });

  // Taken for 100 px wide, the renderer would have its last emoji drawn past the edge of its canvas, that is, not drawn.
  it('draws an emoji at its own size and place while its message, of a fractional width, is scaled', async() => {
    const {renderer, intersect, rect} = await mount();
    renderer.style.width = '99.5px';
    vi.spyOn(renderer, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 24.875, 24.875));
    rect.mockReturnValue(new DOMRect(29.875, 20, 5, 5));
    intersect(true);
    await vi.advanceTimersByTimeAsync(50);
    expectOffsets([40, 79.5, 20]);
  });

  it('only ticks at frame rate while an on-page canvas is playing', async() => {
    await captureDraws();
    const worker = await mount();
    worker.intersect(true);
    await vi.advanceTimersByTimeAsync(50);
    const {default: Player} = await import('@lib/lottie/lottiePlayer');
    const editorPlayer = Object.assign(Object.create(Player.prototype), player, {
      offscreen: false, canvas: [document.createElement('canvas')], paused: true
    });
    wrap.mockResolvedValueOnce({load: async() => editorPlayer});
    const editor = await mount(true, 'chat', '3');
    editor.intersect(true);
    await vi.advanceTimersByTimeAsync(50);
    worker.ticks.mockClear();
    editor.ticks.mockClear();
    await vi.advanceTimersByTimeAsync(200);
    expect(editor.ticks.mock.calls.length).toBeGreaterThan(10);
    expect(worker.ticks).not.toHaveBeenCalled();
    editor.renderer.remove();
    await vi.advanceTimersByTimeAsync(50);
    worker.ticks.mockClear();
    await vi.advanceTimersByTimeAsync(1050);
    expect(worker.ticks).toHaveBeenCalledOnce();
    editor.row.prepend(editor.renderer);
    editor.ticks.mockClear();
    await vi.advanceTimersByTimeAsync(200);
    expect(editor.ticks.mock.calls.length).toBeGreaterThan(10);
    editor.intersect(false);
    await vi.advanceTimersByTimeAsync(50);
    editor.ticks.mockClear();
    await vi.advanceTimersByTimeAsync(500);
    expect(editor.ticks).not.toHaveBeenCalled();
    worker.row.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(20);
    expect(worker.ticks).toHaveBeenCalled();
  });

  it('keeps the paused picture through a scroll and reflow, and follows motion already in progress on resume', async() => {
    const {row, rect, intersect, renderer} = await mount();
    const draw = drawnByHand();
    intersect(true);
    await Promise.resolve();
    draw();
    expect(renderer.lastSentOffsets.get('1')).toEqual([0, 5, 20]);

    idle.isIdle = true;
    await Promise.resolve();
    rect.mockClear();
    send.mockClear();
    const removed = document.createElement('span');
    row.append(removed);
    const transition = (target: HTMLElement, type: string) => {
      target.dispatchEvent(Object.assign(new Event(type), {propertyName: 'transform'}));
    };
    transition(removed, 'transitionrun');
    removed.remove();
    await vi.advanceTimersByTimeAsync(1500);
    row.dir = 'rtl';
    row.dispatchEvent(new Event('scroll'));
    transition(row, 'transitionrun');
    await Promise.resolve();
    expect(draw.asked()).toBe(0);
    expect(rect).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();

    idle.isIdle = false;
    await Promise.resolve();
    for(const left of [35, 25]) {
      rect.mockReturnValue(new DOMRect(left, 15, 20, 20));
      draw();
      expect(renderer.lastSentOffsets.get('1')).toEqual([15, left, 20]);
    }
    transition(row, 'transitionend');
    draw();
    expect(draw.asked()).toBe(0);
    row.dispatchEvent(new Event('scroll'));
    expect(draw.asked()).toBe(1);
  });

  it('uses the visible window for both ticks and pending measurements when the app moves into PiP and back', async() => {
    const {row, ticks, intersect} = await mount();
    const pip = appendFrame().contentWindow!;
    Object.assign(pip, {IntersectionObserver: ManualIntersectionObserverMock});
    const draw = drawnByHand(pip);
    const start = vi.spyOn(pip, 'setInterval').mockReturnValue(123);
    const stop = vi.spyOn(pip, 'clearInterval');
    setDocumentVisibility('hidden');
    intersect(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(100);
    expect(ticks).not.toHaveBeenCalled();
    try {
      moveAppWith(row, pip);
      await Promise.resolve();
      expect(start).toHaveBeenCalledOnce();
      draw();
      expect(ticks).toHaveBeenCalledOnce();
      pip.document.dispatchEvent(new Event('scroll'));
      expect(draw.asked()).toBeGreaterThan(0);
    } finally {
      moveAppWith(row, window);
      await Promise.resolve();
    }

    expect(stop).toHaveBeenCalledWith(123);
    draw();
    expect(ticks).toHaveBeenCalledOnce();
    setDocumentVisibility('visible', true);
    await vi.advanceTimersByTimeAsync(100);
    expect(ticks).toHaveBeenCalledTimes(2);
  });

  it('plays for the remaining copy, pauses across detachment, and stops when the owner goes away', async() => {
    const a = await mount(), b = await mount();
    a.intersect(true);
    b.intersect(true);
    a.intersect(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(player.paused).toBe(false);
    expect(b.ticks).toHaveBeenCalledOnce();
    b.row.remove();
    expect(player.paused).toBe(true);
    a.ticks.mockClear();
    await vi.advanceTimersByTimeAsync(100);
    expect(a.ticks).not.toHaveBeenCalled();
    document.body.append(b.row);
    expect(player.paused).toBe(false);
    b.ticks.mockClear();
    await vi.advanceTimersByTimeAsync(100);
    expect(b.ticks).toHaveBeenCalledOnce();
    owner.destroy();
    expect(intersector.getAnimations(b.emoji)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1100);
    expect(player.remove).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('canvases out of sight', () => {
  const SCREEN = 400;

  /** `place` scrolls the canvas to that many screens below what is seen, `seen` the first time leaves a picture on it */
  async function mountInChat({group = 'chat-1', seen = true}: {group?: AnimationItemGroup, seen?: boolean} = {}) {
    const mounted = await mount(false, group);
    const {renderer, row, intersect} = mounted;
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, SCREEN));
    const box = vi.spyOn(renderer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 20));
    const nextFrame = () => vi.advanceTimersByTimeAsync(20);
    const place = async(screens: number) => {
      box.mockReturnValue(new DOMRect(0, screens > 0 ? SCREEN * (1 + screens) : 0, 300, 20));
      row.dispatchEvent(new Event('scroll'));
      await nextFrame();
      return renderer.style.visibility;
    };
    if(seen) {
      intersect(true);
      await nextFrame();
      intersect(false);
    }

    return {...mounted, nextFrame, place};
  }

  it('takes off a canvas far below and puts it back a screen before it is seen', async() => {
    const playing = await mountInChat(), {place} = await mountInChat();
    playing.intersect(true);
    await playing.nextFrame();
    expect(await place(1.4)).toBe('');
    expect(await place(1.6)).toBe('hidden');
    expect(await place(1.1)).toBe('hidden');
    expect(await place(1)).toBe('');
    expect(playing.renderer.style.visibility).toBe('');
  });

  it('settles all of them when the first one has to change', async() => {
    const playing = await mountInChat(), a = await mountInChat(), b = await mountInChat();
    playing.intersect(true);
    await a.place(1.4);
    expect(a.renderer.style.visibility).toBe('');
    await b.place(1.6);
    expect([a, b].map(({renderer}) => renderer.style.visibility)).toEqual(['hidden', 'hidden']);
    await a.place(1.2);
    expect(a.renderer.style.visibility).toBe('hidden');
    await b.place(0.9);
    expect([a, b].map(({renderer}) => renderer.style.visibility)).toEqual(['', '']);
  });

  it('has one with nothing drawn on it only while it is in sight', async() => {
    const playing = await mountInChat(), {place, renderer} = await mountInChat({seen: false});
    playing.intersect(true);
    expect(renderer.lastSentOffsets.size).toBe(0);
    expect(await place(0.6)).toBe('hidden');
    expect(await place(0.1)).toBe('hidden');
    expect(await place(0)).toBe('');
  });

  it.each([
    ['nothing plays any more', (playing: Awaited<ReturnType<typeof mountInChat>>) => playing.intersect(false)],
    ['the window is blurred', () => { idle.isIdle = true; }]
  ])('puts them back at once when %s: nothing measures them then', async(_, stop) => {
    const playing = await mountInChat(), {place, renderer} = await mountInChat();
    playing.intersect(true);
    expect(await place(3)).toBe('hidden');
    stop(playing);
    await Promise.resolve();
    expect(renderer.style.visibility).toBe('');
    expect(await place(5)).toBe('');
  });

  it('leaves alone a chat held still, a canvas out of the page and those that are not of messages', async() => {
    const playing = await mountInChat({group: 'EMOJI'}), inChat = await mountInChat(), detached = await mountInChat({group: 'chat-2'});
    playing.intersect(true);
    expect(await inChat.place(3)).toBe('hidden');
    expect(await detached.place(3)).toBe('hidden');
    detached.row.remove();
    expect(detached.renderer.style.visibility).toBe('');
    intersector.lockIntersectionGroup('chat-1');
    try {
      expect(await inChat.place(4)).toBe('');
    } finally {
      intersector.unlockIntersectionGroup('chat-1');
    }

    const inPanel = await mountInChat({group: 'emoticons-dropdown'});
    expect(await inPanel.place(5)).toBe('');
  });
});
