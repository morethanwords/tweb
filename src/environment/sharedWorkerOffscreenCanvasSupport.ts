/**
 * A tab-owned OffscreenCanvas transferred to a SharedWorker may be hosted in another renderer process, and the browser then
 * kills the tab (bad-message crash). Renderers that transfer one use a per-tab Worker, gated on this instead of IS_SHARED_WORKER_SUPPORTED.
 */
const IS_SHARED_WORKER_OFFSCREEN_CANVAS_SUPPORTED = false;

export default IS_SHARED_WORKER_OFFSCREEN_CANVAS_SUPPORTED;
