import {numberThousandSplitterForStars} from '@helpers/number/numberThousandSplitter';
import classNames from '@helpers/string/classNames';
import {Message} from '@layer';
import {i18n} from '@lib/langPack';
import {SUGGESTED_POST_WAIT_FOR_REWARD_HOURS} from '@appManagers/constants';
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
      if(scheduleDate < getServerTime()) scheduleDate = undefined;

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
      const pays = !canManageDirectMessages && !!price && +price.amount > 0;
      // * an element, not the fragment: the text is drawn again when the language changes, and a fragment is emptied
      // * by the first drawing
      const publishingDate = pays && scheduleDate ? document.createElement('span') : undefined;
      publishingDate?.append(formatFullSentTime(scheduleDate));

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
              SUGGESTED_POST_WAIT_FOR_REWARD_HOURS
            ] : []),
            ...(pays ? [
              wrapStarsAmount(price),
              ...(publishingDate ? [publishingDate] : [])
            ] : [])
          ],
          button: {langKey: 'SuggestedPosts.Accept'}
        });

        await managers.monoforumDialogsStorage.toggleSuggestedPostApproval({
          parentPeerId: props.message.peerId,
          messageId: props.message.mid
        });
      } catch{ }
    };

    const onRejectClick = () => {
      showSuggestedPostRejectPopup({
        peerId: props.message.peerId,
        messageId: props.message.mid
      });
    };

    const onSuggestChangesClick = () => {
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
