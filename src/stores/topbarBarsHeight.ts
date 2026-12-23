import {createRoot, createSignal} from 'solid-js';
import {hotEffect} from '@helpers/hotModule';
import {observeResize} from '@components/resizeObserver';

// read off a box as tall as the call and audio bars once laid out, so it follows the stylesheet whatever gives them, with no style read
const [height, setHeight] = createRoot(() => createSignal(0));

hotEffect(import.meta.hot, () => {
  const box = document.createElement('div');
  box.style.cssText = 'position: fixed; top: 0; left: 0; width: 0; visibility: hidden; pointer-events: none; height: calc(var(--topbar-floating-call-height) + var(--topbar-floating-audio-height));';
  document.body.append(box);
  const unobserve = observeResize(box, (entry) => setHeight(entry.contentRect.height));
  return () => {
    unobserve();
    box.remove();
  };
});

export default function useTopbarBarsHeight() {
  return height;
}
