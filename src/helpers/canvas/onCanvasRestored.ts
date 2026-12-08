/*
 * * Chromium loses what every canvas holds when the GPU goes from under it - a laptop put to sleep, its lid
 * * closed, a driver reset: each 2D context, on the page or not, in a worker too, fires `contextlost`, and
 * * half a second later `contextrestored` - empty, an opaque one black. A bitmap made of a canvas is gone with
 * * it. What is drawn every frame comes back with the next one; what was drawn once has to be drawn again.
 */

import ListenerSetter from '@helpers/listenerSetter';

export type RestorableCanvas = HTMLCanvasElement | OffscreenCanvas;

/**
 * For a small canvas drawn once and kept: in memory rather than on the GPU, it is not lost at all, nor a bitmap made
 * of it
 */
export const KEPT_IN_MEMORY: CanvasRenderingContext2DSettings = {willReadFrequently: true};

/** Whether the canvas's 2D context is lost and not back yet. */
export function isCanvasContextLost(canvas: RestorableCanvas) {
  const context = (canvas as HTMLCanvasElement).getContext('2d');
  return !!context?.isContextLost?.();
}

/**
 * Calls `redraw` when the canvases are back after a loss: `canvases` are the one drawn on and those its picture
 * is drawn from, and it is drawn when the last of them is back. Returns what stops it.
 */
export default function onCanvasRestored(canvases: RestorableCanvas[], redraw: () => void) {
  const onRestored = () => {
    if(!canvases.some(isCanvasContextLost)) {
      redraw();
    }
  };

  const listenerSetter = new ListenerSetter();
  for(const canvas of canvases) {
    listenerSetter.add(canvas)('contextrestored', onRestored);
  }

  return () => listenerSetter.removeAll();
}
