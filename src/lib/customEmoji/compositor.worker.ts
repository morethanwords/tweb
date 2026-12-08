import applyColorOnContext, {paintFrameTinted} from '@helpers/canvas/applyColorOnContext';
import {readThreadMemory, sumCanvasBytes} from '@lib/debug/memoryStats';
import listenMessagePort from '@helpers/listenMessagePort';
import compositorMessagePort from '@lib/customEmoji/compositorMessagePort';
import {CUSTOM_EMOJI_FADE_IN_DURATION, CUSTOM_EMOJI_FRAME_INTERVAL} from '@lib/customEmoji/constants';
import onCanvasRestored from '@helpers/canvas/onCanvasRestored';

type CompositorGroup = {playerReqId: number, textColored: boolean, skipFade: boolean, offsets: number[], fadeStartTime: number, painted: boolean};
// * a canvas of a renderer: the one it was attached with, over the whole box, or (a box taller than a band,
// * `@helpers/dom/nearBands`) the one of a band, `top` device pixels below the box's top
// * `cleared`: blanked on purpose, and left blank by a lost GPU's restore until painted again
type CompositorTile = {canvas: OffscreenCanvas, context: OffscreenCanvasRenderingContext2D, top: number, cleared?: boolean};
type CompositorRenderer = {tiles: CompositorTile[], dpr: number, color: string, fadeEnabled: boolean, groups: Map<DocId, CompositorGroup>, dirty: boolean, suspended: boolean};

const renderers: Map<number, CompositorRenderer> = new Map();
const latestFrames: Map<number, ImageBitmap> = new Map(); // playerReqId -> latest frame
const decodePorts: Map<number, MessagePort> = new Map(); // lottie workerId -> port

// sticker path: a lottie item that owns its own OffscreenCanvas(es) 1:1 (the 'canvas' offscreen mode),
// routed here instead of presenting inside the shared lottie worker. Keyed by the item reqId, which is
// how its decoded frames arrive over decodePort. Separate from the emoji renderer/group model on purpose.
type StickerSurface = {canvas: OffscreenCanvas, context: OffscreenCanvasRenderingContext2D};
type StickerRenderer = {surfaces: StickerSurface[], color: string, latestFrame?: ImageBitmap};
const stickerRenderers: Map<number, StickerRenderer> = new Map(); // lottie item reqId -> sticker surface(s)

// mirrors the shared lottie worker's paintStaged(): draw the frame 1:1, then optional color tint
const paintSticker = (sticker: StickerRenderer) => {
  const {latestFrame, color} = sticker;
  if(!latestFrame) {
    return;
  }

  for(const {canvas, context} of sticker.surfaces) {
    context.clearRect(0, 0, canvas.width, canvas.height);
    paintFrameTinted(context, latestFrame, color);
  }
};

let flushTimeout: number;

const withRenderer = (rendererId: number, callback: (renderer: CompositorRenderer) => void) => {
  const renderer = renderers.get(rendererId);
  if(renderer) callback(renderer);
};

const forEachRendererReferencing = (playerReqId: number, callback: (renderer: CompositorRenderer) => void) => {
  for(const renderer of renderers.values()) {
    for(const group of renderer.groups.values()) {
      if(group.playerReqId === playerReqId) {
        callback(renderer);
        break;
      }
    }
  }
};

const isPlayerReferenced = (playerReqId: number) => {
  let referenced = false;
  forEachRendererReferencing(playerReqId, () => {
    referenced = true;
  });

  return referenced;
};

// without this, dead players' last bitmaps accumulate for the tab's lifetime
const releasePlayerFrameIfOrphan = (playerReqId: number) => {
  if(isPlayerReferenced(playerReqId)) {
    return;
  }

  latestFrames.get(playerReqId)?.close?.();
  latestFrames.delete(playerReqId);
};

const clearTiles = (tiles: CompositorTile[]) => {
  for(const {canvas, context} of tiles) {
    context.clearRect(0, 0, canvas.width, canvas.height);
  }
};

const makeTile = (rendererId: number, canvas: OffscreenCanvas): CompositorTile => {
  const tile: CompositorTile = {canvas, context: canvas.getContext('2d'), top: 0};
  // * a lost GPU empties it, and emoji held still send no frame that would draw them again: drawn with the frames
  // * kept here, as a band that comes near is
  onCanvasRestored([canvas], () => withRenderer(rendererId, (renderer) => {
    if(!tile.cleared && renderer.tiles.includes(tile)) {
      paintRenderer(rendererId, renderer, [tile]);
    }
  }));

  return tile;
};

// the exact op sequence of the UI renderer paint (customEmoji/renderer.ts render()) minus DOM, on its canvases or
// (`tiles`) some of them; returns whether a fade is still in progress (so the flush loop keeps repainting for alpha)
const paintRenderer = (rendererId: number, renderer: CompositorRenderer, tiles = renderer.tiles) => {
  const {dpr} = renderer;
  for(const tile of tiles) {
    tile.cleared = false;
  }

  clearTiles(tiles);

  let fading = false;
  const now = performance.now();
  for(const [groupId, group] of renderer.groups) {
    if(!group.offsets.length) {
      continue;
    }

    const frame = latestFrames.get(group.playerReqId);
    if(!frame) {
      continue;
    }

    let alpha = 1;
    if(!group.skipFade && renderer.fadeEnabled) {
      if(!group.fadeStartTime) {
        group.fadeStartTime = now; // start the fade on first paint
      }

      alpha = Math.min(1, (now - group.fadeStartTime) / CUSTOM_EMOJI_FADE_IN_DURATION);
      if(alpha < 1) {
        fading = true;
      }
    }

    let drawn = false;
    for(let i = 0; i < group.offsets.length; i += 3) {
      const top = Math.round(group.offsets[i] * dpr);
      const left = Math.round(group.offsets[i + 1] * dpr);
      let frameWidth = frame.width;
      let frameHeight = frame.height;

      const elementWidth = Math.round(group.offsets[i + 2] * dpr);
      if(elementWidth !== frameWidth) {
        frameWidth = elementWidth;
        frameHeight = elementWidth;
      }

      // * on every canvas it is in: an emoji on the line between two bands is on both
      for(const {canvas, context, top: tileTop} of tiles) {
        const y = top - tileTop;
        if(left < 0 || left > canvas.width - frameWidth || y >= canvas.height || y + frameHeight <= 0) {
          continue;
        }

        drawn = true;
        if(alpha < 1) {
          context.globalAlpha = alpha;
        }

        context.drawImage(frame, left, y, frameWidth, frameHeight);

        if(group.textColored && renderer.color) {
          applyColorOnContext(context, renderer.color, left, y, frameWidth, frameHeight);
        }

        if(alpha < 1) {
          context.globalAlpha = 1;
        }
      }
    }

    // * only where it was drawn: a paint of the bands that come near may not reach it, and its placeholders are what
    // * shows it until one does
    if(drawn && !group.painted && alpha >= 1) {
      group.painted = true; // one-shot; fires once the group is fully faded in (immediately when skipFade / fade disabled). re-armed by resetFade
      compositorMessagePort.invokeVoid('groupPainted', {rendererId, groupId});
    }
  }

  return fading;
};

const flush = () => {
  flushTimeout = undefined;

  let anyFading = false;
  for(const [rendererId, renderer] of renderers) {
    if(!renderer.dirty || renderer.suspended) {
      continue;
    }

    const fading = paintRenderer(rendererId, renderer);
    renderer.dirty = fading; // keep fading renderers dirty so alpha animates even when frames pause
    anyFading ||= fading;
  }

  if(anyFading) {
    scheduleFlush(); // re-arm while anything is dirty, self-stop otherwise
  }
};

const scheduleFlush = () => {
  if(flushTimeout !== undefined) {
    return;
  }

  // single coalescing timer; no rAF anywhere (timer discipline matches the lottie workers)
  flushTimeout = setTimeout(flush, CUSTOM_EMOJI_FRAME_INTERVAL) as any as number;
};

// * resizing clears the canvas, and the flush that draws it again is a frame away - the emoji
// * would blink out in between. What is on it is carried over into the new box instead, so the
// * flush replaces a picture rather than filling a hole. It keeps its own size, from the corner
// * the offsets are measured from: the emoji stay where they were for that one frame instead of
// * being scaled with the box - a box that grows a little every frame (a details opening) would
// * have them riding up and down with it. Not for a band's canvas that comes near the screen, which is drawn at once, nor
// * for one that leaves it (a pixel, it shows nothing)
const resizeTile = ({canvas, context}: CompositorTile, width: number, height: number, carry: boolean) => {
  const {width: oldWidth, height: oldHeight} = canvas;
  if(oldWidth === width && oldHeight === height) {
    return;
  }

  let carried: OffscreenCanvas;
  if(carry && oldWidth && oldHeight && width && height) {
    carried = new OffscreenCanvas(oldWidth, oldHeight);
    carried.getContext('2d').drawImage(canvas, 0, 0);
  }

  canvas.width = width;
  canvas.height = height;

  if(carried) {
    context.drawImage(carried, 0, 0);
  }
};

const onDecodedFrame = ({data}: MessageEvent<{reqId: number, frame: ImageBitmap}>) => {
  const sticker = stickerRenderers.get(data.reqId);
  if(sticker) {
    sticker.latestFrame?.close?.();
    sticker.latestFrame = data.frame;
    paintSticker(sticker); // dedicated worker => same-process placeholder present, no cross-process frame sink
    return;
  }

  latestFrames.get(data.reqId)?.close?.();

  let dirty = false;
  forEachRendererReferencing(data.reqId, (renderer) => {
    renderer.dirty = dirty = true;
  });

  if(!dirty) {
    // no group references the player: either a trailing in-flight frame racing a detach
    // (the decode ports have no FIFO with the RPC port) or an early frame before attachGroup -
    // nothing would ever close the bitmap, and a live player posts the next one within ~16 ms
    data.frame.close?.();
    latestFrames.delete(data.reqId);
    return;
  }

  latestFrames.set(data.reqId, data.frame);
  scheduleFlush();
};

compositorMessagePort.addMultipleEventsListeners({
  attachRenderer: ({rendererId, canvas, dpr, fadeEnabled}) => {
    renderers.set(rendererId, {
      tiles: [makeTile(rendererId, canvas)],
      dpr,
      color: undefined,
      fadeEnabled,
      groups: new Map(),
      dirty: false,
      suspended: false
    });
  },

  detachRenderer: ({rendererId}) => withRenderer(rendererId, (renderer) => {
    renderers.delete(rendererId);
    for(const group of renderer.groups.values()) {
      releasePlayerFrameIfOrphan(group.playerReqId);
    }
  }),

  // * one canvas over the box, or (`tiles`) one a band: the first is the one the renderer was attached with, one that
  // * comes later comes with the first size it is given, and the last ones go with a box that shrank
  resizeRenderer: ({rendererId, width, height, tiles}) => withRenderer(rendererId, (renderer) => {
    const sizes = tiles || [{top: 0, width, height}];
    renderer.tiles.length = sizes.length;
    const shown: CompositorTile[] = [];
    sizes.forEach((size, index) => {
      if(size.canvas) {
        renderer.tiles[index] = makeTile(rendererId, size.canvas);
      }

      const tile = renderer.tiles[index];
      const parked = size.width * size.height <= 1;
      const comes = !parked && (!!size.canvas || tile.canvas.width * tile.canvas.height <= 1);
      if(comes) shown.push(tile);
      tile.top = size.top;
      resizeTile(tile, size.width, size.height, !parked && !comes);
    });

    // * a band that comes near is drawn in the task that shows it, with what the renderer has - even one held still,
    // * which would otherwise lack its picture until its emoji play again: only that band then, the others keep theirs
    if(shown.length && !renderer.suspended) {
      renderer.dirty = paintRenderer(rendererId, renderer);
    } else {
      if(shown.length) paintRenderer(rendererId, renderer, shown);
      renderer.dirty = true;
    }

    if(renderer.dirty) {
      scheduleFlush();
    }
  }),

  configRenderer: (payload) => withRenderer(payload.rendererId, (renderer) => {
    if('color' in payload) renderer.color = payload.color;
    if('fadeEnabled' in payload) renderer.fadeEnabled = payload.fadeEnabled;
    if('dpr' in payload) renderer.dpr = payload.dpr;
    renderer.dirty = true;
    scheduleFlush();
  }),

  attachGroup: ({rendererId, groupId, playerReqId, textColored, skipFade}) => withRenderer(rendererId, (renderer) => {
    const existing = renderer.groups.get(groupId);
    if(existing) {
      // re-attach (reactions re-render, instantView shared renderer): preserve offsets and
      // fadeStartTime so a visible group neither blanks nor re-fades; reset only painted
      // so groupPainted re-arms
      const previousPlayerReqId = existing.playerReqId;
      existing.playerReqId = playerReqId;
      existing.textColored = textColored;
      existing.skipFade = skipFade;
      existing.painted = false;
      if(previousPlayerReqId !== playerReqId) {
        releasePlayerFrameIfOrphan(previousPlayerReqId);
      }
      return;
    }

    renderer.groups.set(groupId, {
      playerReqId,
      textColored,
      skipFade,
      offsets: [],
      fadeStartTime: 0,
      painted: false
    });
  }),

  // The player died globally (sent when its last synced-player middleware drops): every renderer's
  // groups still drawing it go, or they would keep its last bitmap until those renderers detach
  // entirely. Keyed by the player, not by a renderer: the one that let it go may be gone by then, as
  // the release waits a moment for another element to take the player over.
  detachPlayer: ({playerReqId}) => {
    for(const renderer of renderers.values()) {
      for(const [groupId, group] of renderer.groups) {
        if(group.playerReqId === playerReqId) {
          renderer.groups.delete(groupId);
          renderer.dirty = true;
        }
      }
    }

    releasePlayerFrameIfOrphan(playerReqId);
    scheduleFlush();
  },

  resetFade: ({rendererId, groupId}) => {
    const group = renderers.get(rendererId)?.groups.get(groupId);
    if(!group) {
      return;
    }

    group.fadeStartTime = 0;
    group.painted = false; // fades + notifies again on viewport re-entry
  },

  setOffsets: ({batch}) => {
    for(const {rendererId, groups} of batch) {
      const renderer = renderers.get(rendererId);
      if(!renderer) {
        continue;
      }

      for(const {groupId, offsets} of groups) {
        const group = renderer.groups.get(groupId);
        if(group) {
          group.offsets = offsets; // empty array => group not painted
        }
      }

      renderer.dirty = true;
    }

    scheduleFlush();
  },

  clearRenderer: ({rendererId}) => withRenderer(rendererId, (renderer) => {
    clearTiles(renderer.tiles);
    renderer.dirty = false;
    for(const tile of renderer.tiles) {
      tile.cleared = true;
    }
  }),

  // legacy freeze parity for "every element paused but still on-screen" (groups keep their
  // offsets): a synced player shared with a playing surface (emoji-set popup over the panel)
  // keeps delivering frames - hold the last painted pixels and defer repaints until resume
  suspendRenderer: ({rendererId, suspended}) => withRenderer(rendererId, (renderer) => {
    renderer.suspended = suspended;
    if(!suspended && renderer.dirty) { // catch up to the frames that arrived while frozen
      scheduleFlush();
    }
  }),

  attachSticker: ({reqId, canvases, color}) => {
    stickerRenderers.get(reqId)?.latestFrame?.close?.(); // defensive: never leak a prior frame on re-attach
    const surfaces = canvases.map((canvas) => ({canvas, context: canvas.getContext('2d')}));
    const sticker: StickerRenderer = {surfaces, color};
    stickerRenderers.set(reqId, sticker);
    // * a lost GPU empties them, and one that stands still sends no frame that would draw it again
    onCanvasRestored(canvases, () => {
      if(stickerRenderers.get(reqId) === sticker) {
        paintSticker(sticker);
      }
    });
    paintSticker(sticker); // paint immediately if a frame is already staged (re-attach); no-op otherwise
  },

  detachSticker: ({reqId}) => {
    const sticker = stickerRenderers.get(reqId);
    if(!sticker) {
      return;
    }

    sticker.latestFrame?.close?.();
    stickerRenderers.delete(reqId);
  },

  resizeSticker: ({reqId, width, height}) => {
    const sticker = stickerRenderers.get(reqId);
    if(!sticker) {
      return;
    }

    for(const {canvas} of sticker.surfaces) { // writing width/height clears the canvas
      canvas.width = width;
      canvas.height = height;
    }

    paintSticker(sticker);
  },

  configSticker: ({reqId, color}) => {
    const sticker = stickerRenderers.get(reqId);
    if(!sticker) {
      return;
    }

    sticker.color = color;
    paintSticker(sticker);
  },

  presentSticker: ({reqId}) => {
    const sticker = stickerRenderers.get(reqId);
    if(sticker) { // re-blit the staged frame - a commit made while the placeholder was detached can be lost
      paintSticker(sticker);
    }
  },

  memoryStats: () => {
    let rendererBytes = 0, groups = 0, stickerBytes = 0, surfaces = 0, frameBytes = 0;
    for(const renderer of renderers.values()) {
      rendererBytes += sumCanvasBytes(renderer.tiles.map(({canvas}) => canvas));
      groups += renderer.groups.size;
    }

    for(const sticker of stickerRenderers.values()) {
      surfaces += sticker.surfaces.length;
      stickerBytes += sumCanvasBytes(sticker.surfaces.map(({canvas}) => canvas));
    }

    frameBytes = sumCanvasBytes(latestFrames.values());

    return readThreadMemory('compositor', {
      renderers: renderers.size,
      rendererCanvasGpuBytes: rendererBytes,
      groups,
      stickerRenderers: stickerRenderers.size,
      stickerSurfaces: surfaces,
      stickerCanvasGpuBytes: stickerBytes,
      latestFrames: latestFrames.size,
      latestFrameGpuBytes: frameBytes,
      decodePorts: decodePorts.size
    });
  },

  decodePort: ({workerId}, _, event) => {
    const port = event.ports[0];
    decodePorts.set(workerId, port);
    port.onmessage = onDecodedFrame;
    port.start?.();
  }
});

listenMessagePort(compositorMessagePort);
