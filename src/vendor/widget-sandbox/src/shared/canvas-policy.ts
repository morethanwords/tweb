// tweb: the canvas object limits the shim, the validator and the renderer share (Web A 1.12, adapted: no live object is
// ever evicted). The shim numbers each kind of handle 1…max and reuses a number once the object that held it is
// collected; all of them live, a new one throws in the widget. The validator stops a widget that sends a handle outside
// that range, a stop past the cap or a path past its segments; the renderer holds the same caps as its own backstop.

/** Live `Path2D` objects of one widget: their handles are 1…CANVAS_MAX_PATHS. */
export const CANVAS_MAX_PATHS = 4096;

/** Live gradients and patterns of one widget together: their handles are 1…CANVAS_MAX_PAINTS. */
export const CANVAS_MAX_PAINTS = 4096;

/** Color stops one gradient takes; the shim ignores those past it, as the renderer does. */
export const CANVAS_MAX_COLOR_STOPS = 256;

/**
 * Commands one `Path2D` may hold, its SVG data counted by `svgSegments`: four times the longest SVG data a strict
 * widget may send (32 K characters), or a little over 32 tasks of a canvas's whole command budget (4000) spent on one
 * path (32 × 4000 = 128,000). It bounds what one handle retains in the renderer, which repeated `addSvgPath` would
 * otherwise grow without new handles; the bytes a segment takes there were not measured.
 */
export const CANVAS_MAX_PATH_SEGMENTS = 131_072;

/**
 * The segments SVG path data may add at most, in O(1): its length. Every segment takes a character at least (a
 * repeated `z`), so the estimate never undercounts; the profile's data is short.
 */
export function svgSegments(d: string): number {
  return d.length;
}

/** Is `id` a handle of a pool of `max` (an integer 1…max)? */
export function isCanvasHandle(id: unknown, max: number): id is number {
  return typeof id === 'number' && Number.isInteger(id) && id >= 1 && id <= max;
}
