import {JSX, Ref, Show, createMemo, createResource, onCleanup, splitProps} from 'solid-js';
import createMiddleware from '@helpers/solid/createMiddleware';
import {attachClassName} from '@helpers/solid/classname';
import {Middleware, MiddlewareHelper} from '@helpers/middleware';
import type LazyLoadQueue from '@components/lazyLoadQueue';

export type MediaComponentProps = {
  class?: string,
  ref?: Ref<HTMLDivElement>,
  onClick?: (e: MouseEvent) => void,
  fallback?: JSX.Element
};

export function MediaTsx<T, R>(props: T & {
  onResult?: (result: R) => void;
  loader: (options: T & {middleware: Middleware, container: HTMLElement}) => Promise<R>;
  itemKey: keyof T;
} & MediaComponentProps) {
  const [local, others] = splitProps(props, ['class', 'ref', 'onResult', 'loader', 'itemKey', 'onClick', 'fallback']);
  let ref: HTMLDivElement;
  const ret = (
    <div
      ref={(_ref) => {
        ref = _ref;
        (local.ref as any)?.(ref);
      }}
      onClick={local.onClick}
    ></div>
  );
  // * the wrapper puts classes of its own on the container (`media-container-fitted` and the like), which decide the
  // * media's fit: the caller's classes are added and taken away by themselves, never by writing the whole attribute,
  // * which a re-render of what holds the media (an edited rich message) would otherwise do
  attachClassName(ref, () => local.class);

  const item = createMemo(() => (others as any)[local.itemKey], undefined, {
    equals: (a, b) => a === b || (!!a && !!b && (a._ === 'photo' || a._ === 'document') && a._ === b._ && a.id === b.id)
  });
  const componentMiddleware = createMiddleware().get();
  let loadMiddlewareHelper: MiddlewareHelper;
  // * a load the wrapper queued (`lazyLoadQueue`, by the container) and not yet started goes with what it was for — the
  // * item replaced, the component gone: a queue keeps what it was given until it is seen, and a box taken away never is
  const dropQueued = () => {
    const queue = (others as {lazyLoadQueue?: LazyLoadQueue | false}).lazyLoadQueue;
    if(queue) queue.delete({div: ref});
  };
  onCleanup(dropQueued);
  const [result] = createResource(item, (item) => {
    if(loadMiddlewareHelper) dropQueued();
    loadMiddlewareHelper?.destroy();
    loadMiddlewareHelper = componentMiddleware.create();
    const middleware = loadMiddlewareHelper.get();
    ref.replaceChildren();
    return local.loader({
      ...others as any,
      item,
      middleware,
      container: ref
    }).then(async(result: R) => {
      if(!middleware()) {
        return;
      }

      local.onResult?.(result);
      return result;
    });
  });

  return (
    <Show when={result.latest} fallback={local.fallback}>
      {ret}
    </Show>
  );
}
