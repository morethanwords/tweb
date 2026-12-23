/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/** Gives a canvas a size, and says whether it changed: a size assigned clears the canvas, even the one it has */
export default function resizeCanvas(canvas: {width: number, height: number}, width: number, height: number) {
  if(canvas.width === width && canvas.height === height) {
    return false;
  }

  canvas.width = width;
  canvas.height = height;
  return true;
}
