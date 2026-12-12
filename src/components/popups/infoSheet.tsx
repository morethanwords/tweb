import {Show, type JSX} from 'solid-js';
import type {AppManagers} from '@lib/managers';
import PopupElement from '@components/popups/indexTsx';
import styles from '@components/popups/infoSheet.module.scss';

export default function InfoSheet(props: {
  managers?: AppManagers,
  show?: boolean,
  class?: string,
  bodyClass?: string,
  footerClass?: string,
  onClose?: () => void,
  onCloseAfterTimeout?: () => void,
  noCloseButton?: boolean,
  footer: JSX.Element,
  children: JSX.Element
}) {
  return (
    <PopupElement
      class={props.class ?? styles.popup}
      managers={props.managers}
      show={props.show}
      onClose={props.onClose}
      onCloseAfterTimeout={props.onCloseAfterTimeout}
      closable
      old
    >
      <Show when={!props.noCloseButton}>
        <PopupElement.Header floating>
          <PopupElement.CloseButton />
        </PopupElement.Header>
      </Show>
      <PopupElement.Body class={props.bodyClass ?? styles.body}>
        {props.children}
      </PopupElement.Body>
      <PopupElement.Footer class={props.footerClass}>
        {props.footer}
      </PopupElement.Footer>
    </PopupElement>
  );
}
