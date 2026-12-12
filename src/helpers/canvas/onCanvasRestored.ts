// Chromium empties every canvas when the GPU is lost (sleep, driver reset) and fires `contextrestored`: what was drawn once has to be drawn again.

import ListenerSetter from '@helpers/listenerSetter';

export type RestorableCanvas = HTMLCanvasElement | OffscreenCanvas;

/**
 * For a small canvas drawn once and kept: in memory rather than on the GPU, it is not lost at all, nor a bitmap made
 * of it
 */
export const KEPT_IN_MEMORY: CanvasRenderingContext2DSettings = {willReadFrequently: true};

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
