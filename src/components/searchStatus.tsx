import {JSX} from 'solid-js';
import classNames from '@helpers/string/classNames';
import {PreloaderTsx} from '@components/putPreloader';
import styles from '@components/searchStatus.module.scss';

export function SearchLoading(props: {
  class?: string,
  'aria-label'?: string
}) {
  return (
    <div
      class={classNames(styles.loading, props.class)}
      role="status"
      aria-live="polite"
      aria-label={props['aria-label']}
    >
      <PreloaderTsx class={styles.preloader} />
    </div>
  );
}

export function SearchEmpty(props: {
  children: JSX.Element,
  class?: string
}) {
  return (
    <div class={classNames(styles.empty, props.class)} role="status" aria-live="polite">
      {props.children}
    </div>
  );
}
