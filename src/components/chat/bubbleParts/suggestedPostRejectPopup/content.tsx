import useSuggestedPostApproval from '@components/chat/bubbleParts/useSuggestedPostApproval';
import {createSignal} from 'solid-js';
import {I18nTsx} from '@helpers/solid/i18n';
import defineSolidElement, {PassedProps} from '@lib/solidjs/defineSolidElement';
import {InputFieldTsx} from '@components/inputFieldTsx';
import ripple from '@components/ripple';
import Space from '@components/space';
import styles from '@components/chat/bubbleParts/suggestedPostRejectPopup/style.module.scss';
ripple; // keep

if(import.meta.hot) import.meta.hot.accept();


type Props = {
  peerId: PeerId;
  messageId: number;
  onFinish: () => void;
};

const MAX_LENGTH = 100;

const SuggestedPostRejectPopupContent = defineSolidElement({
  name: 'suggested-post-reject-popup-content',
  component: (props: PassedProps<Props>) => {
    const [comment, setComment] = createSignal('');

    const tooLong = () => comment().length > MAX_LENGTH;

    let button!: HTMLButtonElement;
    const {isSending, send} = useSuggestedPostApproval('reject suggested post error', () => props.onFinish(), () => button);

    const onFinish = () => {
      if(tooLong()) return;
      void send({
        parentPeerId: props.peerId,
        messageId: props.messageId,
        reject: true,
        rejectComment: comment() || undefined
      });
    };

    return <>
      <Space amount="0.5rem" />

      <div inert={isSending() || undefined}>
        <InputFieldTsx value={comment()} onRawInput={setComment} label='SuggestedPosts.RejectComment.Label' maxLength={MAX_LENGTH} />
      </div>
      <div class={styles.Caption}>
        <I18nTsx key='SuggestedPosts.RejectComment.Caption' />
      </div>

      <Space amount="2rem" />

      <button
        ref={button}
        use:ripple
        class="btn-primary btn-color-primary btn-large"
        onClick={onFinish}
        disabled={tooLong() || isSending()}
        aria-busy={isSending()}
      >
        <I18nTsx key='SuggestedPosts.Reject' />
      </button>

      <Space amount="0.5rem" />
    </>;
  }
});

export default SuggestedPostRejectPopupContent;
