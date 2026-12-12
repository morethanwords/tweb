import classNames from '@helpers/string/classNames';
import {batch, createMemo, createSignal, JSX, mergeProps, onCleanup, onMount, Ref} from 'solid-js';
import styles from './autoHeight.module.scss';


export const AutoHeight = (inProps: {
  ref?: Ref<HTMLDivElement>;
  children: JSX.Element;
  overflowHidden?: boolean;
  outerClass?: string;
  hasTransition?: boolean;
}) => {
  const props = mergeProps({hasTransition: true}, inProps);

  let contentRef!: HTMLDivElement;

  const [canHaveHeight, setCanHaveHeight] = createSignal(false);
  const [height, setHeight] = createSignal(0);

  const canHaveHeightAndTransition = createMemo(() => canHaveHeight() && props.hasTransition);

  onMount(() => {
    const observer = new ResizeObserver(() => {
      // a hidden screen reports nothing to measure: keep its last height
      if(!contentRef.getClientRects().length) {
        return;
      }

      batch(() => {
        setCanHaveHeight(true);
        setHeight(contentRef.offsetHeight);
      });
    });

    observer.observe(contentRef);

    onCleanup(() => observer.disconnect());
  });

  return (
    <div
      ref={props.ref}
      class={classNames(props.outerClass, styles.outer)}
      classList={{
        [styles.overflowHidden]: props.overflowHidden,
        [styles.hasTransition]: canHaveHeightAndTransition()
      }}
      style={{
        'height': canHaveHeightAndTransition() ? `${height()}px` : undefined
      }}
    >
      <div ref={contentRef}>{props.children}</div>
    </div>
  );
};
