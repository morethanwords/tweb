import {For, Index} from 'solid-js';
import classNames from '@helpers/string/classNames';
import {Skeleton} from '@components/skeleton';
import styles from '@components/news/news.module.scss';

/**
 * Stand-ins for the news while they load: the compact cells' or the expanded posts' silhouettes, in their own
 * layout, under the shared skeleton's glint. The bars' lengths go round a few sets, so they are not all alike.
 */
const LINES = [[100, 92, 58], [96, 100, 71], [100, 84, 46], [88, 100, 64]];
const NAMES = [38, 52, 30, 46];

function Shape(props: {class: string, width?: number}) {
  return <Skeleton.Div secondary class={props.class} style={props.width ? {width: props.width + '%'} : undefined} />;
}

// * the name's bar and the text's lines of the `index`th stand-in, in either layout
function NameBar(props: {index: number}) {
  return <Shape class={styles.skeletonBar} width={NAMES[props.index % NAMES.length]} />;
}

function LineBars(props: {index: number}) {
  return <For each={LINES[props.index % LINES.length]}>{(width) => <Shape class={styles.skeletonBar} width={width} />}</For>;
}

function SkeletonCell(props: {index: number}) {
  return (
    <div class={classNames(styles.cell, styles.skeletonItem)}>
      <div class={styles.source}>
        <Shape class={styles.skeletonAvatar} />
        <NameBar index={props.index} />
        <Shape class={styles.skeletonBar} width={12} />
      </div>
      <div class={classNames(styles.text, styles.skeletonText)}>
        <LineBars index={props.index} />
      </div>
      <Shape class={styles.thumb} />
    </div>
  );
}

function SkeletonPost(props: {index: number}) {
  return (
    <div class={classNames(styles.post, styles.skeletonItem)}>
      <Shape class={styles.skeletonPostAvatar} />
      <div class={styles.postBody}>
        <div class={styles.postHeader}>
          <NameBar index={props.index} />
          <Shape class={classNames(styles.skeletonBar, styles.skeletonEnd)} width={14} />
        </div>
        <div class={styles.skeletonLines}>
          <LineBars index={props.index} />
        </div>
        <Shape class={styles.skeletonMedia} />
      </div>
    </div>
  );
}

export default function NewsSkeleton(props: {expanded: boolean, count: number, ref?: (element: HTMLElement) => void}) {
  return (
    <div
      ref={props.ref}
      class={classNames(props.expanded ? styles.list : styles.grid, styles.skeletonGroup)}
      aria-hidden="true"
    >
      <Index each={Array.from({length: props.count})}>{(_, index) => props.expanded ?
        <SkeletonPost index={index} /> :
        <SkeletonCell index={index} />
      }</Index>
    </div>
  );
}
