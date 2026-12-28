import type {JSX} from 'solid-js';
import {render} from 'solid-js/web';
import SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';

type MountElement = HTMLElement & {disposeMount?: () => void};

/**
 * Find the previous mount by class in the document. Hot reload can leave multiple module instances with separate
 * state.
 */
export function unmountAfter(anchor: HTMLElement, className: string) {
  anchor.ownerDocument.querySelectorAll<MountElement>('.' + className).forEach((element) => {
    element.disposeMount?.();
    element.remove();
  });
}

export default function mountAfter(anchor: HTMLElement, className: string, content: () => JSX.Element) {
  unmountAfter(anchor, className);

  const container: MountElement = anchor.ownerDocument.createElement('div');
  container.classList.add(className);
  anchor.after(container);
  container.disposeMount = render(() => (
    <SolidJSHotReloadGuardProvider>
      {content()}
    </SolidJSHotReloadGuardProvider>
  ), container);
  return container;
}
