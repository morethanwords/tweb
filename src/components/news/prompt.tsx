import {children as resolveChildren, createUniqueId, JSX, Ref, Show} from 'solid-js';
import classNames from '@helpers/string/classNames';
import A11yButton from '@components/a11yButton';
import styles from '@components/news/news.module.scss';

export default function NewsPrompt(props: {
  ref?: Ref<HTMLElement>,
  title: JSX.Element,
  children?: JSX.Element,
  actions?: JSX.Element
}) {
  const titleId = createUniqueId();
  const content = resolveChildren(() => props.children);
  const actions = resolveChildren(() => props.actions);
  return (
    <section ref={props.ref} class={styles.interests} aria-labelledby={titleId}>
      <h3 id={titleId} class={styles.interestsTitle}>{props.title}</h3>
      <Show when={content()}>
        <div class={styles.interestsTopics} role="group" aria-labelledby={titleId}>{content()}</div>
      </Show>
      <Show when={actions()}>
        <div class={styles.promptActions}>{actions()}</div>
      </Show>
    </section>
  );
}

export function NewsPromptButton(props: {primary?: boolean, onClick: () => void, children: JSX.Element}) {
  return (
    <A11yButton
      role="button"
      class={classNames(
        'btn-primary btn-control',
        props.primary ? 'btn-color-primary' : 'btn-primary-transparent primary',
        styles.promptButton
      )}
      ripple
      onClick={props.onClick}
    >
      {props.children}
    </A11yButton>
  );
}
