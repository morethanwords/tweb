import sequentialDom from '@helpers/sequentialDom';
import isInDOM from '@helpers/dom/isInDOM';
import {renderImageFromUrlPromise} from '@helpers/dom/renderImageFromUrl';

const UNMOUNT_THUMBS = true;

export default function renderMediaWithFadeIn({
  container,
  media,
  url,
  needFadeIn,
  aspecter = container,
  thumbImage,
  fadeInElement = media as any,
  onRender,
  onRenderFinish,
  useRenderCache
}: {
  container: HTMLElement,
  media: Parameters<typeof renderImageFromUrlPromise>[0],
  url: string,
  needFadeIn: boolean,
  aspecter?: HTMLElement,
  thumbImage?: HTMLElement,
  fadeInElement?: HTMLElement,
  onRender?: () => void,
  onRenderFinish?: () => void,
  useRenderCache?: boolean
}) {
  if(needFadeIn) {
    fadeInElement.classList.add('fade-in');
  }

  const promise = renderImageFromUrlPromise(media, url, useRenderCache).then(() => {
    return sequentialDom.mutateElement(container, () => {
      aspecter?.append(media);
      onRender?.();

      // not mounted even by `onRender`, it will not be seen without the picture: there is nothing to fade in over
      if(needFadeIn && isInDOM(container)) {
        fadeInElement.addEventListener('animationend', () => {
          sequentialDom.mutate(() => {
            fadeInElement.classList.remove('fade-in');
            UNMOUNT_THUMBS && thumbImage?.remove();
            container.classList.add('no-background');
            onRenderFinish?.();
          });
        }, {once: true});
      } else {
        fadeInElement.classList.remove('fade-in');
        UNMOUNT_THUMBS && thumbImage?.remove();
        container.classList.add('no-background');
        onRenderFinish?.();
      }
    });
  });

  return promise;
}
