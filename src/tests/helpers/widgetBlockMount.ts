import type {JSX} from 'solid-js';
import pause from '@helpers/schedulers/pause';

/**
 * Renders a widget block into a new container attached to the document and waits (20 turns at most) until the mocked
 * runtime has been asked for a host: `inits` is the list the suite's `mockWidgetRuntime` fills as hosts are made.
 */
export async function mountWidgetBlock(render: (code: () => JSX.Element, element: HTMLElement) => () => void, block: () => JSX.Element, inits: unknown[]) {
  const attachment = document.createElement('div');
  const dispose = render(block, attachment);
  document.body.append(attachment);
  for(let i = 0; i < 20 && !inits.length; i++) await pause(0);
  return {attachment, dispose};
}
