import {createSignal, For, JSX, Show} from 'solid-js';
import PopupElement from '@components/popups/indexTsx';
import FeatureRows, {FeatureRow} from '@components/featureRows';
import {createPopup} from '@components/popups/indexTsx';
import InfoSheet from '@components/popups/infoSheet';
import styles from '@components/popups/featureDetails.module.scss';
import MediaHeader, {MediaHeaderStickerProps} from '@components/mediaHeader';
import type {AppManagers} from '@lib/managers';

export interface FeatureDetailsButton {
  text: JSX.Element;
  onClick?: (close: () => void) => MaybePromise<boolean | void>;
  isCancel?: boolean;
  isSecondary?: boolean;
}

type FeatureDetailsPopupProps = {
  sticker: Omit<MediaHeaderStickerProps, 'onReady'>,
  title?: JSX.Element,
  subtitle?: JSX.Element,
  subtitleSecondary?: boolean,
  rows: FeatureRow[],
  caption?: {
    title?: JSX.Element,
    subtitle?: JSX.Element
  },
  buttons: FeatureDetailsButton[],
  onClose?: () => void,
  managers?: AppManagers
};

export default function showFeatureDetailsPopup(props: FeatureDetailsPopupProps) {
  const [show, setShow] = createSignal(false);
  const close = () => setShow(false);

  createPopup(() => (
    <InfoSheet
      class={styles.popup}
      bodyClass={styles.popupBody}
      show={show()}
      onClose={props.onClose}
      managers={props.managers}
      footer={
        <For each={props.buttons}>{(button) => (
          <PopupElement.FooterButton
            callback={button.onClick ? () => button.onClick?.(close) : close}
            cancel={button.isCancel}
            color={button.isSecondary ? 'secondary' : undefined}
          >
            {button.text}
          </PopupElement.FooterButton>
        )}</For>
      }
    >
      <MediaHeader>
        <MediaHeader.Sticker {...props.sticker} onReady={() => setShow(true)} />
        <Show when={props.title}>
          <MediaHeader.Title>{props.title}</MediaHeader.Title>
        </Show>
        <Show when={props.subtitle}>
          <MediaHeader.Subtitle color={props.subtitleSecondary ? 'secondary' : undefined}>{props.subtitle}</MediaHeader.Subtitle>
        </Show>
      </MediaHeader>
      <FeatureRows rows={props.rows} />
      <Show when={props.caption}>
        <div class={styles.caption}>
          <Show when={props.caption.title}>
            <div class={styles.captionTitle}>{props.caption.title}</div>
          </Show>
          <Show when={props.caption.subtitle}>
            <div class={styles.captionSubtitle}>{props.caption.subtitle}</div>
          </Show>
        </div>
      </Show>
    </InfoSheet>
  ));

  return close;
}
