import toastError from '@components/toastError';
import classNames from '@helpers/string/classNames';
import {Show} from 'solid-js';
import {Chat as MTChat, Message} from '@layer';
import {i18n} from '@lib/langPack';
import {getPaidPostTermHours} from '@helpers/paidPostTerm';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import hasRights from '@appManagers/utils/chats/hasRights';
import {useChat} from '@stores/peers';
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

    const {formattedCommission, wrapPriceAfterCommission} = useFormattedCommission();

    // * accepting publishes to the channel: an admin without the right to post there can only refuse
    const canAccept = () => {
      if(!props.chat.canManageDirectMessages) return true;
      const channelId = (useChat(props.chat.peerId.toChatId()) as MTChat.channel)?.linked_monoforum_id;
      return !channelId || hasRights(useChat(channelId) as MTChat.channel, 'post_messages');
    };

    const onAcceptClick = async() => {
      const managers = bindManagersToSession(rootScope.managers);
      const canManageDirectMessages = await managers.appPeersManager.canManageDirectMessages(props.message.peerId);
      const offered = props.message.suggested_post?.price;
      const price = offered && +offered.amount > 0 ? offered : undefined;
      let scheduleDate = props.message.suggested_post?.schedule_date || undefined;
      if(scheduleDate !== undefined && scheduleDate < getServerTime()) scheduleDate = undefined;

      if(canManageDirectMessages && !scheduleDate) {
        showSuggestedPostAcceptWithTimePopup({
          message: props.message,
          peerId: props.chat.peerId,
          HotReloadGuard,
          price
        });
        return;
      }

      // * the subscriber is the one who pays: the confirmation says how much and when, as tdesktop's does - the price
      // * in the message may be far above, out of sight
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

      const pays = !canManageDirectMessages && !!price;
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
            price ? 'SuggestedPosts.AcceptOfferDescription.ForAdminPaid' : 'SuggestedPosts.AcceptOfferDescription.ForAdmin' :
            pays ?
              scheduleDate ? 'SuggestedPosts.AcceptOfferDescription.ForSubscriberPaid' : 'SuggestedPosts.AcceptOfferDescription.ForSubscriberPaidNow' :
              'SuggestedPosts.AcceptOfferDescription.ForSubscriber',
          descriptionLangArgs: [
            await wrapPeerTitle({peerId: props.message.fromId, onlyFirstName: true}),
            ...(canManageDirectMessages && price ? [
              wrapPriceAfterCommission(price),
              formattedCommission(price),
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

    const RejectButton = () => (
      <ReplyMarkupLayout.Button textClass="reply-markup-suggested-action" onClick={onRejectClick}>
        {Icon('crossround_filled')}{/* @once */i18n('SuggestedPosts.Reject')}
      </ReplyMarkupLayout.Button>
    );

    return (
      <Show
        when={canAccept()}
        fallback={<ReplyMarkupLayout><ReplyMarkupLayout.Row><RejectButton /></ReplyMarkupLayout.Row></ReplyMarkupLayout>}
      >
        <ReplyMarkupLayout>
          <ReplyMarkupLayout.Row>
            <RejectButton />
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
      </Show>
    );
  }
});

export default SuggestedPostReplyMarkupContent;
