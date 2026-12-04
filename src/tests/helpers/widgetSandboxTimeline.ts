// A document timeline and Element.prototype.getAnimations for the widget renderer in jsdom, which has neither. The
// renderer captures both when it is imported (renderer/core.ts `frameTimeOf`, `getAnimationsOf`): import this module
// before it, in a test file of its own.

/** The time of the document's timeline, which tells the renderer one frame from the next; null: no timeline. */
export const timeline = {time: 1000 as number | null};

class AnimationTimeline {
  get currentTime() {
    return timeline.time;
  }
}
const documentTimeline = new AnimationTimeline();
Object.assign(globalThis, {AnimationTimeline});
Object.defineProperty(Document.prototype, 'timeline', {configurable: true, get: () => documentTimeline});

/** The getAnimations() calls made: of an element alone, and with its subtree; `onCall` sees each, and answers it. */
export const animationCalls = {
  own: 0,
  subtree: 0,
  onCall: (_subtree: boolean): Animation[] => []
};
Object.defineProperty(Element.prototype, 'getAnimations', {
  configurable: true,
  writable: true,
  value(options?: {subtree?: boolean}) {
    const subtree = !!options?.subtree;
    if(subtree) animationCalls.subtree++;
    else animationCalls.own++;
    return animationCalls.onCall(subtree);
  }
});
