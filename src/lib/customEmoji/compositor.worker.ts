import applyColorOnContext, {paintFrameTinted} from '@helpers/canvas/applyColorOnContext';
import {readThreadMemory, sumCanvasBytes} from '@lib/debug/memoryStats';
import listenMessagePort from '@helpers/listenMessagePort';
import compositorMessagePort from '@lib/customEmoji/compositorMessagePort';
import {CUSTOM_EMOJI_FADE_IN_DURATION, CUSTOM_EMOJI_FRAME_INTERVAL} from '@lib/customEmoji/constants';
import onCanvasRestored from '@helpers/canvas/onCanvasRestored';

type CompositorGroup = {playerReqId: number, textColored: boolean, skipFade: boolean, offsets: number[], fadeStartTime: number, painted: boolean};
// `cleared`: blanked on purpose, and left blank by a lost GPU's restore until painted again.
type CompositorTile = {canvas: OffscreenCanvas, context: OffscreenCanvasRenderingContext2D, top: number, cleared?: boolean};
type CompositorRenderer = {tiles: CompositorTile[], dpr: number, color: string, fadeEnabled: boolean, groups: Map<DocId, CompositorGroup>, dirty: boolean, suspended: boolean};

const renderers: Map<number, CompositorRenderer> = new Map();
// * a Lottie player's frame, or a video emoji's (`videoFrame`)
type CompositorFrame = ImageBitmap | VideoFrame;
const latestFrames: Map<number, CompositorFrame> = new Map();
const isVideoFrame = (frame: CompositorFrame): frame is VideoFrame => (frame as VideoFrame).displayWidth !== undefined;
const getFrameWidth = (frame: CompositorFrame) => (frame as ImageBitmap).width ?? (frame as VideoFrame).displayWidth;
const getFrameHeight = (frame: CompositorFrame) => (frame as ImageBitmap).height ?? (frame as VideoFrame).displayHeight;
const decodePorts: Map<number, MessagePort> = new Map(); // lottie workerId -> port

// Sticker path: a lottie item owning its own OffscreenCanvas(es) 1:1, keyed by the item reqId its decoded frames arrive with over decodePort. Separate from the emoji renderer/group model on purpose.
type StickerSurface = {canvas: OffscreenCanvas, context: OffscreenCanvasRenderingContext2D};
type StickerRenderer = {surfaces: StickerSurface[], color: string, latestFrame?: ImageBitmap};
const stickerRenderers: Map<number, StickerRenderer> = new Map();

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
  // A lost GPU empties it, and emoji held still send no frame to draw them again: drawn with the frames kept here.
  onCanvasRestored([canvas], () => withRenderer(rendererId, (renderer) => {
    if(!tile.cleared && renderer.tiles.includes(tile)) {
      paintRenderer(rendererId, renderer, [tile]);
    }
  }));

  return tile;
};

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
        group.fadeStartTime = now;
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
      let frameWidth = getFrameWidth(frame);
      let frameHeight = getFrameHeight(frame);

      const elementWidth = Math.round(group.offsets[i + 2] * dpr);
      if(elementWidth !== frameWidth) {
        // * a video's frame keeps its shape (a video sticker in a rich text, in a box of its own size), a Lottie one's is
        // * square
        frameHeight = isVideoFrame(frame) ? Math.round(elementWidth * frameHeight / frameWidth) : elementWidth;
        frameWidth = elementWidth;
      }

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
      group.painted = true;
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
    renderer.dirty = fading;
    anyFading ||= fading;
  }

  if(anyFading) {
    scheduleFlush();
  }
};

const scheduleFlush = () => {
  if(flushTimeout !== undefined) {
    return;
  }

  flushTimeout = setTimeout(flush, CUSTOM_EMOJI_FRAME_INTERVAL) as any as number;
};

// Resizing clears the canvas and the flush that redraws it is a frame away, so what is on it is carried over into the new box at its own size
// from the offsets' corner (not scaled: a box growing a little every frame would have the emoji riding up and down). Not for a band's canvas
// that comes near the screen (drawn at once), nor one that leaves it (a pixel).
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

// * the latest frame of a player the groups drawing it are drawn with
const takeFrame = (reqId: number, frame: CompositorFrame) => {
  latestFrames.get(reqId)?.close?.();

  let dirty = false;
  forEachRendererReferencing(reqId, (renderer) => {
    renderer.dirty = dirty = true;
  });

  if(!dirty) {
    // No group references the player: a trailing in-flight frame racing a detach (the decode ports have no FIFO with the RPC port) or an early
    // frame before attachGroup; nothing would close the bitmap.
    frame.close?.();
    latestFrames.delete(reqId);
    return;
  }

  latestFrames.set(reqId, frame);
  scheduleFlush();
};

const onDecodedFrame = ({data}: MessageEvent<{reqId: number, frame: ImageBitmap}>) => {
  const sticker = stickerRenderers.get(data.reqId);
  if(sticker) {
    sticker.latestFrame?.close?.();
    sticker.latestFrame = data.frame;
    paintSticker(sticker);
    return;
  }

  takeFrame(data.reqId, data.frame);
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

    // A band that comes near is drawn in the task that shows it, even one held still, which would otherwise lack its picture until its emoji play again.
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
      // Re-attach (reactions re-render, instantView shared renderer): keep offsets and fadeStartTime so a visible group neither blanks nor re-fades; reset only painted.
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

  // Keyed by the player, not a renderer: the one that let it go may be gone by then, as the release waits a moment for another element to take it over.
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

  // * a video emoji's frame, as a Lottie player's come over the decode ports
  videoFrame: ({playerReqId, frame}) => takeFrame(playerReqId, frame),

  resetFade: ({rendererId, groupId}) => {
    const group = renderers.get(rendererId)?.groups.get(groupId);
    if(!group) {
      return;
    }

    group.fadeStartTime = 0;
    group.painted = false;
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
          group.offsets = offsets;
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

  // A synced player shared with a playing surface (emoji-set popup over the panel) keeps delivering frames: hold the last painted pixels and defer repaints until resume.
  suspendRenderer: ({rendererId, suspended}) => withRenderer(rendererId, (renderer) => {
    renderer.suspended = suspended;
    if(!suspended && renderer.dirty) {
      scheduleFlush();
    }
  }),

  attachSticker: ({reqId, canvases, color}) => {
    stickerRenderers.get(reqId)?.latestFrame?.close?.();
    const surfaces = canvases.map((canvas) => ({canvas, context: canvas.getContext('2d')}));
    const sticker: StickerRenderer = {surfaces, color};
    stickerRenderers.set(reqId, sticker);
    onCanvasRestored(canvases, () => {
      if(stickerRenderers.get(reqId) === sticker) {
        paintSticker(sticker);
      }
    });
    paintSticker(sticker);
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

    for(const {canvas} of sticker.surfaces) {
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
    if(sticker) {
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

    frameBytes = sumCanvasBytes([...latestFrames.values()].map((frame) => ({width: getFrameWidth(frame), height: getFrameHeight(frame)})));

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
