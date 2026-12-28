import toastError from '@components/toastError';
import {numberThousandSplitterForStars} from '@helpers/number/numberThousandSplitter';
import classNames from '@helpers/string/classNames';
import {Message} from '@layer';
import {i18n} from '@lib/langPack';
import {getPaidPostTermHours} from '@helpers/paidPostTerm';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import defineSolidElement, {PassedProps} from '@lib/solidjs/defineSolidElement';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import confirmationPopup from '@components/confirmationPopup';
import Icon from '@components/icon';
import ReplyMarkupLayout from '@components/chat/bubbleParts/replyMarkupLayout';
import ripple from '@components/ripple';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import type Chat from '@components/chat/chat';
import showSuggestedPostAcceptWithTimePopup from '@components/chat/bubbleParts/suggestedPostAcceptWithTimePopup';
import {useFormattedCommission} from '@components/chat/bubbleParts/suggestedPostAcceptWithTimePopup/useFormattedCommission';
import showSuggestedPostRejectPopup from '@components/chat/bubbleParts/suggestedPostRejectPopup';
import wrapStarsAmount from '@components/wrappers/starsAmount';
import {formatFullSentTime} from '@helpers/date';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getServerTime} from '@stores/serverTime';
ripple; // keep

if(import.meta.hot) import.meta.hot.accept();


type Props = {
  chat: Chat;
  message: Message.message;
};

const SuggestedPostReplyMarkupContent = defineSolidElement({
  name: 'suggested-post-reply-markup-content',
  component: (props: PassedProps<Props>) => {
    const {rootScope, HotReloadGuard} = useHotReloadGuard();

    const {commission, formattedCommission} = useFormattedCommission();

    const onAcceptClick = async() => {
      const managers = bindManagersToSession(rootScope.managers);
      const canManageDirectMessages = await managers.appPeersManager.canManageDirectMessages(props.message.peerId);
      const stars = props.message.suggested_post?.price?._ === 'starsAmount' && +props.message.suggested_post?.price?.amount || undefined;
      let scheduleDate = props.message.suggested_post?.schedule_date || undefined;
      if(scheduleDate !== undefined && scheduleDate < getServerTime()) scheduleDate = undefined;

      if(canManageDirectMessages && !scheduleDate) {
        showSuggestedPostAcceptWithTimePopup({
          message: props.message,
          peerId: props.chat.peerId,
          HotReloadGuard,
          offeredStars: stars
        });
        return;
      }

      // * the subscriber is the one who pays: the confirmation says how much and when, as tdesktop's does - the price
      // * in the message may be far above, out of sight
      const price = props.message.suggested_post?.price;
      const approve = async() => {
        const messageId = props.message.mid;
        if(messageId === undefined) return;
        try {
          await managers.monoforumDialogsStorage.toggleSuggestedPostApproval({
            parentPeerId: props.message.peerId ?? getPeerId(props.message.peer_id),
            messageId
          });
        } catch(err) {
          toastError(err as ApiError, 'accept suggested post error', managers);
          return false;
        }
      };

      const pays = !canManageDirectMessages && !!price && +price.amount > 0;
      // * an element, not the fragment: the text is drawn again when the language changes, and a fragment is emptied
      // * by the first drawing
      let publishingDate: HTMLSpanElement | undefined;
      if(pays && scheduleDate) {
        publishingDate = document.createElement('span');
        publishingDate.append(formatFullSentTime(scheduleDate));
      }

      try {
        await confirmationPopup({
          className: 'suggested-post-popup',
          titleLangKey: 'SuggestedPosts.AcceptOffer',
          descriptionLangKey: canManageDirectMessages ?
            stars ? 'SuggestedPosts.AcceptOfferDescription.ForAdminPaid' : 'SuggestedPosts.AcceptOfferDescription.ForAdmin' :
            pays ?
              scheduleDate ? 'SuggestedPosts.AcceptOfferDescription.ForSubscriberPaid' : 'SuggestedPosts.AcceptOfferDescription.ForSubscriberPaidNow' :
              'SuggestedPosts.AcceptOfferDescription.ForSubscriber',
          descriptionLangArgs: [
            await wrapPeerTitle({peerId: props.message.fromId, onlyFirstName: true}),
            ...(canManageDirectMessages && stars ? [
              i18n('Stars', [numberThousandSplitterForStars((stars * commission()).toFixed(2))]),
              formattedCommission(),
              getPaidPostTermHours()
            ] : []),
            ...(pays ? [
              wrapStarsAmount(price),
              ...(publishingDate ? [publishingDate] : [])
            ] : [])
          ],
          button: {langKey: 'SuggestedPosts.Accept', callback: approve}
        });
      } catch{}
    };

    const onRejectClick = () => {
      if(props.message.mid === undefined) return;
      showSuggestedPostRejectPopup({
        peerId: props.message.peerId ?? getPeerId(props.message.peer_id),
        messageId: props.message.mid
      });
    };

    const onSuggestChangesClick = () => {
      if(props.message.mid === undefined) return;
      props.chat.input.initSuggestPostChange(props.message.mid);
    };

    return (
      <ReplyMarkupLayout>
        <ReplyMarkupLayout.Row>
          <ReplyMarkupLayout.Button textClass="reply-markup-suggested-action" onClick={onRejectClick}>
            {Icon('crossround_filled')}{/* @once */i18n('SuggestedPosts.Reject')}
          </ReplyMarkupLayout.Button>
          <ReplyMarkupLayout.Button textClass="reply-markup-suggested-action" onClick={onAcceptClick}>
            {Icon('checkround_filled')}{/* @once */i18n('SuggestedPosts.Accept')}
          </ReplyMarkupLayout.Button>
        </ReplyMarkupLayout.Row>
        <ReplyMarkupLayout.Row>
          <ReplyMarkupLayout.Button textClass="reply-markup-suggested-action" onClick={onSuggestChangesClick}>
            {Icon('newchat_filled')}{/* @once */i18n('SuggestedPosts.SuggestChanges')}
          </ReplyMarkupLayout.Button>
        </ReplyMarkupLayout.Row>
      </ReplyMarkupLayout>
    );
  }
});

export default SuggestedPostReplyMarkupContent;
