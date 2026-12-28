import useSuggestedPostApproval from '@components/chat/bubbleParts/useSuggestedPostApproval';
import {createSignal, Match, Switch} from 'solid-js';
import {numberThousandSplitterForStars} from '@helpers/number/numberThousandSplitter';
import {I18nTsx} from '@helpers/solid/i18n';
import {Message} from '@layer';
import {NULL_PEER_ID} from '@appManagers/constants';
import {getPaidPostTermHours} from '@helpers/paidPostTerm';
import defineSolidElement, {PassedProps} from '@lib/solidjs/defineSolidElement';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import ripple from '@components/ripple';
import Space from '@components/space';
import PublishTimeField from '@components/chat/suggestPostPopup/publishTimeField';
import styles from '@components/chat/bubbleParts/suggestedPostAcceptWithTimePopup/styles.module.scss';
import {useFormattedCommission} from '@components/chat/bubbleParts/suggestedPostAcceptWithTimePopup/useFormattedCommission';
ripple; // keep

if(import.meta.hot) import.meta.hot.accept();


type Props = {
  peerId: PeerId;
  message: Message.message;
  offeredStars?: number;
  onFinish: () => void;
};

const SuggestedPostAcceptWithTimePopupContent = defineSolidElement({
  name: 'suggested-post-accept-with-time-popup-content',
  component: (props: PassedProps<Props>) => {
    const [publishTimestamp, setPublishTimestamp] = createSignal<number>();

    const {commission, formattedCommission} = useFormattedCommission();


    let button!: HTMLButtonElement;
    const {isSending, send} = useSuggestedPostApproval('accept suggested post error', () => props.onFinish(), () => button);

    const onFinish = () => {
      if(props.message.mid === undefined) return props.onFinish();
      void send({
        parentPeerId: props.peerId,
        messageId: props.message.mid,
        scheduleTimestamp: publishTimestamp()
      });
    };

    return <>
      <Space amount="0.5rem" />

      <div class={styles.Description}>
        <Switch>
          <Match when={props.offeredStars}>
            {(offeredStars) => (
              <I18nTsx
                key='SuggestedPosts.AcceptOfferDescription.ForAdminPaid'
                args={[
                  <PeerTitleTsx peerId={props.message.fromId ?? NULL_PEER_ID} />,
                  <I18nTsx key='Stars' args={[numberThousandSplitterForStars(offeredStars() * commission())]} />,
                  formattedCommission(),
                  getPaidPostTermHours() + ''
                ]}
              />
            )}
          </Match>
          <Match when>
            <I18nTsx
              key='SuggestedPosts.AcceptOfferDescription.ForAdmin'
              args={[<PeerTitleTsx peerId={props.message.fromId ?? NULL_PEER_ID} />]}
            />
          </Match>
        </Switch>
      </div>

      <Space amount="1.5rem" />

      <div inert={isSending() || undefined}>
        <PublishTimeField
          noTimeLangKey='SuggestedPosts.PublishingTime.PublishNow'
          value={publishTimestamp() ?? 0}
          onChange={setPublishTimestamp}
        />
      </div>

      <Space amount="2rem" />

      <button
        ref={button}
        use:ripple
        class="btn-primary btn-color-primary btn-large"
        onClick={onFinish}
        disabled={isSending()}
        aria-busy={isSending()}
      >
        <I18nTsx key='SuggestedPosts.Accept' />
      </button>

      <Space amount="0.5rem" />
    </>;
  }
});

export default SuggestedPostAcceptWithTimePopupContent;
