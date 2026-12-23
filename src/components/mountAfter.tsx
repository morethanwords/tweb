import type {JSX} from 'solid-js';
import {render} from 'solid-js/web';
import SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';

type MountElement = HTMLElement & {disposeMount?: () => void};

/**
 * Find the previous mount by class in the document. Hot reload can leave multiple module instances with separate
 * state.
 */
export default function mountAfter(anchor: HTMLElement, className: string, content: () => JSX.Element) {
  const doc = anchor.ownerDocument;
  doc.querySelectorAll<MountElement>('.' + className).forEach((element) => {
    element.disposeMount?.();
    element.remove();
  });

  const container: MountElement = doc.createElement('div');
  container.classList.add(className);
  anchor.after(container);
  container.disposeMount = render(() => (
    <SolidJSHotReloadGuardProvider>
      {content()}
    </SolidJSHotReloadGuardProvider>
  ), container);
  return container;
}
