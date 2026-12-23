import {JSX, Show} from 'solid-js';

import classNames from '@helpers/string/classNames';

import styles from '@/pages/authFlow.module.scss';

export type AuthCardProps = {
  class?: string;
  header?: JSX.Element;
  inputWrapper?: boolean;
  children?: JSX.Element;
};

export default function AuthCard(props: AuthCardProps): JSX.Element {
  const useInputWrapper = () => props.inputWrapper !== false;

  return (
    <div class={classNames(styles.card, props.class)}>
      {props.header}
      <Show when={useInputWrapper()} fallback={props.children}>
        <div class="input-wrapper">{props.children}</div>
      </Show>
    </div>
  );
}
