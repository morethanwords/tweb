import type {JSX} from 'solid-js';
import pause from '@helpers/schedulers/pause';

export async function mountWidgetBlock(render: (code: () => JSX.Element, element: HTMLElement) => () => void, block: () => JSX.Element, inits: unknown[]) {
  const attachment = document.createElement('div');
  const dispose = render(block, attachment);
  document.body.append(attachment);
  for(let i = 0; i < 20 && !inits.length; i++) await pause(0);
  return {attachment, dispose};
}
