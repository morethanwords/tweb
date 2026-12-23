import {createEffect, JSX, Show} from 'solid-js';

import {AutoHeight} from '@components/autoHeight';

import styles from '@/pages/authFlow.module.scss';

let seed = 0;

export default function AuthCardError(props: {
  content: JSX.Element,
  describes?: HTMLElement
}) {
  const id = 'auth-card-error-' + (++seed);

  createEffect(() => {
    const input = props.describes;
    if(!input) {
      return;
    }

    if(props.content) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', id);
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  });

  return (
    <AutoHeight overflowHidden>
      <Show when={props.content}>
        {/* the element is inserted the moment there is an error, which is what makes
            assistive tech read it out */}
        <div id={id} role="alert" class={styles.errorLabel}>{props.content}</div>
      </Show>
    </AutoHeight>
  );
}
