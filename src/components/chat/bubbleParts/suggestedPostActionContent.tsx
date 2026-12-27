import {Match, onCleanup, Show, Switch} from 'solid-js';
import {formatFullSentTime} from '@helpers/date';
import {I18nTsx} from '@helpers/solid/i18n';
import wrapStarsAmount from '@components/wrappers/starsAmount';
import {Message, MessageAction, StarsAmount} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import rootScope from '@lib/rootScope';
import defineSolidElement, {PassedProps} from '@lib/solidjs/defineSolidElement';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import styles from '@components/chat/bubbleParts/suggestedPostActionContent.module.scss';
import {NULL_PEER_ID} from '@appManagers/constants';
import {getPaidPostTermHours} from '@helpers/paidPostTerm';
import {getServerTime} from '@stores/serverTime';

if(import.meta.hot) import.meta.hot.accept();


const LIMIT_SYMBOLS = 20;

const PriceTsx = (props: {price: StarsAmount}) => <>{wrapStarsAmount(props.price)}</>;

type PossibleAction = MessageAction.messageActionSuggestedPostApproval | MessageAction.messageActionSuggestedPostSuccess | MessageAction.messageActionSuggestedPostRefund;

type Props = {
  message: Message.message | Message.messageService;
  canManageDirectMessages: boolean;

  action?: PossibleAction;
  fromPeerTitle?: HTMLElement;
};

const SuggestedPostActionContent = defineSolidElement({
  name: 'suggested-post-action-content',
  component: (props: PassedProps<Props>) => {
    props.element.classList.add(styles.Container);
    if(import.meta.hot) onCleanup(() => props.element.classList.remove(styles.Container));

    const suggestedPost = () => props.message._ === 'message' ?
      props.message.suggested_post :
      undefined;

    const isChangeSuggestion = () => !!props.message.reply_to;

    const wasPublished = () => props.action?._ === 'messageActionSuggestedPostApproval' && props.action?.schedule_date && props.action.schedule_date <= getServerTime()

    const peerId = () => props.message.peerId ?? getPeerId(props.message.peer_id);
    const savedPeerId = () => props.message.saved_peer_id && getPeerId(props.message.saved_peer_id);
    const chargedPeerId = () => savedPeerId() !== rootScope.myId ? savedPeerId() : undefined;

    const awardedPrice = () => props.action?._ === 'messageActionSuggestedPostSuccess' && props.action.price;

    const isRefundByPayer = () => props.action?._ === 'messageActionSuggestedPostRefund' && !!props.action.pFlags.payer_initiated;

    const chargedPrice = () => props.action?._ === 'messageActionSuggestedPostApproval' && props.action.price ?
      <PriceTsx price={props.action.price} /> :
      undefined;

    const makeEmoji = (text: string) => <span>{wrapEmojiText(text)}</span>;

    const chargedArgs = () => {
      const chargedId = chargedPeerId();
      return chargedId ?
        [makeEmoji('💰'), <PeerTitleTsx peerId={chargedId} onlyFirstName limitSymbols={LIMIT_SYMBOLS} />, chargedPrice()] :
        [makeEmoji('💰'), chargedPrice()];
    };

    return <>
      <div class={styles.Label}>
        <Switch>
          <Match when={suggestedPost() && isChangeSuggestion()}>
            <I18nTsx
              key={props.fromPeerTitle ? 'SuggestedPosts.SuggestedAChange' : 'SuggestedPosts.YouSuggestedAChange'}
              args={props.fromPeerTitle ? [props.fromPeerTitle] : undefined}
            />
          </Match>
          <Match when={suggestedPost()}>
            <I18nTsx
              key={props.fromPeerTitle ? 'SuggestedPosts.SuggestedAPost' : 'SuggestedPosts.YouSuggestedAPost'}
              args={props.fromPeerTitle ? [props.fromPeerTitle] : undefined}
            />
          </Match>
          <Match when={props.action?._ === 'messageActionSuggestedPostRefund'}>
            <I18nTsx
              key={isRefundByPayer() ? 'SuggestedPosts.RefundByPayer' : 'SuggestedPosts.RefundByDeletion'}
              args={[<PeerTitleTsx peerId={savedPeerId() ?? NULL_PEER_ID} onlyFirstName limitSymbols={LIMIT_SYMBOLS} />]}
            />
          </Match>
          <Match when={props.action?._ === 'messageActionSuggestedPostApproval' && props.action?.pFlags?.balance_too_low}>
            <I18nTsx key='SuggestedPosts.BalanceTooLow' args={[wrapEmojiText('❌')]} />
          </Match>
          <Match when={props.action?._ === 'messageActionSuggestedPostApproval' && props.action?.pFlags?.rejected}>
            <I18nTsx
              key={props.fromPeerTitle ? 'SuggestedPosts.RejectedAPost' : 'SuggestedPosts.YouRejectedAPost'}
              args={props.fromPeerTitle ? [wrapEmojiText('❌'), props.fromPeerTitle] : [wrapEmojiText('❌')]}
            />
          </Match>
          <Match when={props.action?._ === 'messageActionSuggestedPostApproval'}>
            <I18nTsx key='SuggestedPosts.AgreementReached' args={[makeEmoji('🤝')]} />
          </Match>
          <Match when={props.action?._ === 'messageActionSuggestedPostSuccess'}>
            <I18nTsx
              key='SuggestedPosts.PostSuccess'
              args={[
                makeEmoji('✅'),
                <PriceTsx price={awardedPrice() as StarsAmount} />
              ]}
            />
          </Match>
        </Switch>
      </div>

      <Show when={suggestedPost()?.price || suggestedPost()?.schedule_date}>
        <div class={styles.Grid}>
          <Show when={suggestedPost()?.price}>
            {(price) => (
              <>
                <div><I18nTsx key='SuggestedPosts.Price' /></div>
                <div class={styles.GridValue}>
                  <PriceTsx price={price()} />
                </div>
              </>
            )}
          </Show>
          <Show when={suggestedPost()?.schedule_date}>
            {(scheduleDate) => (
              <>
                <div><I18nTsx key='SuggestedPosts.Time' /></div>
                <div class={styles.GridValue}>{formatFullSentTime(scheduleDate())}</div>
              </>
            )}
          </Show>
        </div>
      </Show>

      {props.action?._ === 'messageActionSuggestedPostApproval' && props.action.reject_comment && (
        <div class={`${styles.Subtitle} ${styles.center}`}>
          "{props.action.reject_comment}"
        </div>
      )}

      {props.action?._ === 'messageActionSuggestedPostApproval' && !props.action?.pFlags?.balance_too_low && !props.action?.pFlags?.rejected &&
        <>
          <Show when={props.action.schedule_date}>
            {(scheduleDate) => (
              <I18nTsx
                class={styles.Subtitle}
                key={wasPublished() ? 'SuggestedPosts.AgreementReached.Published' : 'SuggestedPosts.AgreementReached.ToBePublished'}
                args={[makeEmoji('📅'), formatFullSentTime(scheduleDate())]}
              />
            )}
          </Show>

          <Show when={props.action.price}>
            <I18nTsx
              class={styles.Subtitle}
              key={chargedPeerId() ? 'SuggestedPosts.AgreementReached.HasBeenCharged' : 'SuggestedPosts.AgreementReached.YouHaveBeenCharged'}
              args={chargedArgs()}
            />

            <I18nTsx
              class={styles.Subtitle}
              key={props.action.price?._ === 'starsTonAmount' ?
                'SuggestedPosts.AgreementReached.WillReceiveTON' :
                'SuggestedPosts.AgreementReached.WillReceive'}
              args={[makeEmoji('⏳'), <PeerTitleTsx peerId={peerId()} limitSymbols={LIMIT_SYMBOLS} />, '' + getPaidPostTermHours()]}
            />

            <I18nTsx
              class={styles.Subtitle}
              key='SuggestedPosts.AgreementReached.WillBeRefunded'
              args={[makeEmoji('🔄'), <PeerTitleTsx peerId={peerId()} limitSymbols={LIMIT_SYMBOLS} />, '' + getPaidPostTermHours()]}
            />
          </Show>
        </>
      }
    </>;
  }
});

export default SuggestedPostActionContent;
