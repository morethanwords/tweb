import type {JSX} from 'solid-js';
import {render} from 'solid-js/web';
import SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';

type MountElement = HTMLElement & {disposeMount?: () => void};

/**
 * A Solid tree of its own in a place right after `anchor` — what the empty chat column shows beside the chats: the tips,
 * News — replacing the one mounted there before under the same `className`. That one is looked for in the page, not
 * in a module's state: a hot update can leave several instances of the module that mounted it alive at once, each of
 * which would only ever see its own.
 */
export default function mountAfter(anchor: HTMLElement, className: string, content: () => JSX.Element) {
  // * in the document the anchor is in: the tab's, or its Picture-in-Picture window's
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
