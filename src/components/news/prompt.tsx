import {children as resolveChildren, createUniqueId, JSX, Ref, Show} from 'solid-js';
import classNames from '@helpers/string/classNames';
import A11yButton from '@components/a11yButton';
import styles from '@components/news/news.module.scss';

/**
 * A question News asks among its posts, as the iOS client asks them — what the feed should lean to, whether the
 * archive's channels are read, whether posts are translated: a title in the middle, what can be picked under it
 * (`children`), and the answers (`actions`).
 */
export default function NewsPrompt(props: {
  ref?: Ref<HTMLElement>,
  title: JSX.Element,
  children?: JSX.Element,
  actions?: JSX.Element
}) {
  const titleId = createUniqueId();
  // * made once: what is asked whether it is there is what is shown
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

/**
 * An answer, as the app's pair of buttons has them (the sign-in screens'): the one that goes on (`primary`) filled with
 * the accent — its contrast-checked fill with Increase Contrast — the others transparent, of the accent's colour.
 */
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
