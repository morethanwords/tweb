import {JSX} from 'solid-js';

import styles from '@components/telegramLogo.module.scss';

if(import.meta.hot) import.meta.hot.accept();

/** As large as what it is put in */
export default function TelegramLogo(): JSX.Element {
  return (
    <svg class={styles.logo} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" aria-hidden="true">
      <use href="#logo"/>
    </svg>
  );
}
