import {StandardLonghandPropertiesHyphen} from 'csstype';
import {Accessor} from 'solid-js';
import useGlobalDocumentEvent from '@helpers/useGlobalDocumentEvent';
import {requestRAF} from '@helpers/solid/requestRAF';
import {useIsCleaned} from '@hooks/useIsCleaned';


export type SwipeDirectiveArgs = {
  globalCursor?: Accessor<StandardLonghandPropertiesHyphen['cursor']>;
  onStart?: (e: PointerEvent | TouchEvent) => void;
  onMove?: (xDiff: number, yDiff: number, e: PointerEvent | TouchEvent) => void;
  onEnd?: (xDiff: number, yDiff: number, e: PointerEvent | TouchEvent) => void;
};

declare module 'solid-js' {
  namespace JSX {
    interface Directives {
      swipe: SwipeDirectiveArgs;
    }
  }
}

export default function swipe(element: HTMLElement, args: Accessor<SwipeDirectiveArgs>) {
  const isCleaned = useIsCleaned();

  let isDragging = false;
  let initialX = 0, initialY = 0;

  const getDiffPointer = (e: PointerEvent) => [
    e.clientX - initialX,
    e.clientY - initialY
  ] as const;

  const getDiffTouch = (e: TouchEvent) => [
    e.changedTouches[0].clientX - initialX,
    e.changedTouches[0].clientY - initialY
  ] as const;

  function handleStart(e: PointerEvent | TouchEvent, x: number, y: number) {
    if(isDragging) return;
    isDragging = true;
    initialX = x;
    initialY = y;

    const {onStart, globalCursor} = args();
    onStart?.(e);

    const cursor = globalCursor?.();
    if(cursor) {
      element.ownerDocument.body.style.setProperty('cursor', cursor, 'important');
      element.style.setProperty('cursor', cursor, 'important');
    }
  }

  let isRAFing = false;
  let callback: () => void;

  function handleMove(e: PointerEvent | TouchEvent, diff: readonly [number, number]) {
    if(!isDragging) return;

    callback = () => {
      const {onMove} = args();
      onMove?.(...diff, e);
    };

    if(isRAFing) return;

    isRAFing = true;
    requestRAF(() => {
      isRAFing = false;
      if(!isDragging || isCleaned()) return;

      callback();
    })
  }

  function handleEnd(e: PointerEvent | TouchEvent, diff: readonly [number, number]) {
    if(!isDragging) return;

    const {onEnd, globalCursor} = args();
    onEnd?.(...diff, e);
    if(globalCursor) {
      element.ownerDocument.body.style.removeProperty('cursor');
      element.style.removeProperty('cursor');
    }

    isDragging = false;
    isRAFing = false;
    initialX = initialY = 0;
  }

  element.addEventListener('pointerdown', (e) => {
    // the browser's menu can take the release of the right button, and the drag would go on without it
    if(e.button) return;
    handleStart(e, e.clientX, e.clientY);
  });

  element.addEventListener('touchstart', (e) => {
    handleStart(e, e.changedTouches[0].clientX, e.changedTouches[0].clientY);
  });

  useGlobalDocumentEvent('pointermove', (e) => {
    handleMove(e, getDiffPointer(e));
  });

  useGlobalDocumentEvent('touchmove', (e) => {
    handleMove(e, getDiffTouch(e));
  });

  useGlobalDocumentEvent('pointermove', (e) => {
    handleMove(e, getDiffPointer(e));
  });

  useGlobalDocumentEvent('pointerup', (e) => {
    handleEnd(e, getDiffPointer(e));
  });

  useGlobalDocumentEvent('touchend', (e) => {
    handleEnd(e, getDiffTouch(e));
  });
}
