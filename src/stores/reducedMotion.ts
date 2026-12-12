import {createRoot, createSignal} from 'solid-js';

const reducedMotion = createRoot(() => {
  const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined;
  const [value, setValue] = createSignal(!!query?.matches);
  query?.addEventListener('change', (event) => setValue(event.matches));
  return value;
});

export default function useReducedMotion() {
  return reducedMotion;
}
