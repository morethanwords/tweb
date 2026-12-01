import getPaidReactionSendAsPeerId from '@appManagers/utils/reactions/getPaidReactionSendAsPeerId';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {i18n} from '@lib/langPack';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {StarsBalance} from '@components/stars/starsAmount';
import {DelimiterWithText} from '@components/chat/giveaway';
import {createEffect, createMemo, createSignal, For, on, onCleanup} from 'solid-js';
import {easeOutCircApply} from '@helpers/easing/easeOutCirc';
import Row from '@components/rowTsx';
import MediaHeader from '@components/mediaHeader';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import rootScope from '@lib/rootScope';
import {Message, MessageReactor, Peer} from '@layer';
import {AvatarNewTsx} from '@components/avatarNew';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {IconTsx} from '@components/iconTsx';
import classNames from '@helpers/string/classNames';
import {Ripple} from '@components/rippleTsx';
import clamp from '@helpers/number/clamp';
import {fastRaf} from '@helpers/schedulers';
import {AnimatedCounter} from '@components/animatedCounter';
import debounce from '@helpers/schedulers/debounce';
import {Sparkles} from '@components/sparkles';
import ChatSendAs from '@components/chat/sendAs';
import Icon from '@components/icon';
import {useAppState} from '@stores/appState';
import {SEND_PAID_REACTION_ANONYMOUS_PEER_ID} from '@appManagers/constants';
import type Chat from '@components/chat/chat';
import {PENDING_PAID_REACTIONS} from '@components/chat/reactions';
import findAndSplice from '@helpers/array/findAndSplice';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import {LimitLineTsx} from '@components/limitLineTsx';
import {I18nTsx} from '@helpers/solid/i18n';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

export default async function showStarReactionPopup(peerId: PeerId, mid: number, chat: Chat) {
  const managers = bindManagersToSession(rootScope.managers);
  // * cancel all pending paid reactions
  PENDING_PAID_REACTIONS.forEach((it) => it.abortController.abort());

  const [peerTitle, message, defaultSendAs] = await Promise.all([
    wrapPeerTitle({peerId}),
    managers.appMessagesManager.getMessageByPeer(peerId, mid) as Promise<Message.message>,
    managers.appReactionsManager.getPaidReactionPrivacy()
  ]);

  // the senders list opens a profile, and that has to close the popup from outside a button
  const [show, setShow] = createSignal(true);

  createPopup(() => {
    const [appState] = useAppState();
    const maximumStars = appState.appConfig.stars_paid_reaction_amount_max;
    const [starsSliderValue, setStarsSliderValue] = createSignal<number>(0.1); // 50 stars
    const topSenders = () => {
      return message.reactions?.top_reactors?.slice() ?? [];
    };

    // * whom the user is shown as - the checkbox, the sender menu and what is sent all start from it
    const myReactor = topSenders().find((sender) => sender.pFlags.my);
    const initialSendAsPeerId = getPaidReactionSendAsPeerId(myReactor, defaultSendAs, rootScope.myId);
    const [sendAsPeerId, setSendAsPeerId] = createSignal<PeerId>(initialSendAsPeerId);
    // * the sender the menu shows, which the checkbox takes when ticked
    const defaultSendAsPeerId: PeerId = initialSendAsPeerId !== SEND_PAID_REACTION_ANONYMOUS_PEER_ID ?
      initialSendAsPeerId :
      (myReactor?.peer_id ? getPeerId(myReactor.peer_id) : rootScope.myId);

    const starsCount = () => {
      const value$ = starsSliderValue();
      const v = easeOutCircApply(1 - value$, 1);
      return Math.max(1, Math.round((1 - v) * maximumStars));
    };

    const hintCounter = new AnimatedCounter({
      reverse: true,
      duration: 50,
      calculateWidth: true
    });
    hintCounter.setCount(starsCount());

    const updateCounterDebounced = debounce((val: number) => fastRaf(() => hintCounter.setCount(val)), 10, true, true);
    createEffect(() => {
      updateCounterDebounced(starsCount());
    });

    // the menu anchors on this element, so it has to exist before `ChatSendAs` is constructed
    const sendAsContainer = document.createElement('div');
    sendAsContainer.classList.add('popup-stars-send-as');

    const sendAs = new ChatSendAs({
      managers,
      menuContainer: sendAsContainer,
      onReady: (el) => {
        sendAsContainer.replaceChildren(
          el,
          Icon('down')
        );
      },
      onChange: (chosenPeerId) => {
        if(sendAsPeerId() === SEND_PAID_REACTION_ANONYMOUS_PEER_ID) return;
        setSendAsPeerId(chosenPeerId);
      },
      forPaidReaction: true,
      defaultPeerId: defaultSendAsPeerId
    });
    sendAs.setPeerId(message.peerId);
    sendAs.update(true);

    onCleanup(() => {
      updateCounterDebounced.clearTimeout();
      hintCounter.destroy();
      sendAs.destroy();
    });

    // * modify privacy
    if(myReactor) createEffect(on(sendAsPeerId, (sendAsPeerId$) => {
      managers.appReactionsManager.togglePaidReactionPrivacy(
        message.peerId,
        message.mid,
        sendAsPeerId$
      );
    }, {defer: true}));

    const mySender = createMemo(() => {
      const existing = topSenders().find((sender) => sender.pFlags.my);
      const sendAsPeerId$ = sendAsPeerId();
      const anonymous = sendAsPeerId$ === SEND_PAID_REACTION_ANONYMOUS_PEER_ID;
      const peerId: Peer = anonymous ? undefined : (
        sendAsPeerId$ === rootScope.myId ?
          {_: 'peerUser', user_id: rootScope.myId} :
          {_: 'peerChannel', channel_id: sendAsPeerId$}
      );

      const reactor: MessageReactor = {
        _: 'messageReactor',
        pFlags: {my: true, anonymous: anonymous || undefined},
        peer_id: peerId,
        get count() {
          return (existing?.count || 0) + starsCount();
        }
      };

      return reactor;
    });

    const topSendersWithMe = createMemo(() => {
      const topSenders$ = topSenders();
      findAndSplice(topSenders$, (sender) => sender.pFlags.my);
      topSenders$.push(mySender());
      return topSenders$.sort((a, b) => b.count - a.count).slice(0, 3);
    });

    const sparkles = (
      <Sparkles
        count={clamp(starsCount(), 20, 100)}
        mode="progress"
      />
    );

    const renderSender = (sender: MessageReactor.messageReactor) => {
      const senderPeerId = getPeerId(sender.peer_id);
      const anonymous = sender.pFlags.anonymous;
      let ret = (
        <div
          class={classNames('popup-star-reaction-senders-item', !anonymous && 'is-clickable')}
          onClick={() => {
            if(anonymous) return;
            hotReloadGuard.appImManager.setInnerPeer({
              peerId: senderPeerId,
              stack: {peerId, mid}
            });
            setShow(false);
          }}
        >
          <div class="popup-star-reaction-senders-avatar-wrap">
            {anonymous ? (
              <div class="popup-star-reaction-senders-item-anonymous">
                <img src="assets/img/anon_paid_reaction.png" alt="Anonymous" />
              </div>
            ) : (
              <AvatarNewTsx peerId={senderPeerId} size={60} />
            )}
            <div class="popup-star-reaction-senders-amount">
              <IconTsx icon="star" />
              {sender.count}
            </div>
          </div>
          {anonymous ? (
            <div class="peer-title">
              {i18n('AuthorHiddenShort')}
            </div>
          ) : (
            <PeerTitleTsx
              peerId={senderPeerId}
            />
          )}
        </div>
      );

      if(!anonymous) {
        ret = (
          <Ripple>
            {ret}
          </Ripple>
        );
      }

      return ret;
    };

    return (
      <PopupElement
        managers={managers}
        class="popup-stars popup-star-reaction"
        closable
        old
        show={show()}
      >
        <PopupElement.Header>
          <PopupElement.CloseButton />
          {sendAsContainer}
          <StarsBalance />
        </PopupElement.Header>
        <PopupElement.Scrollable>
          <PopupElement.Body>
            <LimitLineTsx
              ariaLabel="StarsReactionTitle"
              ariaValueText={String(starsCount())}
              class="popup-stars-slider"
              filledProgressElement={sparkles as HTMLElement}
              progress={starsSliderValue()}
              onScrub={setStarsSliderValue}
              hint={
                <div class="popup-stars-slider-hint">
                  {hintCounter.container}
                  <Sparkles mode="button" />
                </div>
              }
              hintIcon="star"
            />
            <MediaHeader class="popup-stars-intro">
              <MediaHeader.Title>{i18n('StarsReactionTitle')}</MediaHeader.Title>
              <MediaHeader.Subtitle>{i18n('StarsReactionText', [peerTitle])}</MediaHeader.Subtitle>
            </MediaHeader>
            <div class="popup-star-reaction-senders">
              <DelimiterWithText
                langKey="StarsReactionTopSenders"
                class="popup-star-reaction-senders-delimiter"
                textClass="popup-star-reaction-senders-text"
              />
              <div class="popup-star-reaction-senders-list">
                <For each={topSendersWithMe()}>
                  {renderSender}
                </For>
              </div>
            </div>
            <div class="popup-star-reaction-checkbox">
              <Row class="popup-star-reaction-checkbox-row">
                <Row.CheckboxField>
                  <CheckboxFieldTsx
                    checked={initialSendAsPeerId !== SEND_PAID_REACTION_ANONYMOUS_PEER_ID}
                    onChange={(checked) => {
                      setSendAsPeerId(checked ? sendAs.getSendAsPeerId() : SEND_PAID_REACTION_ANONYMOUS_PEER_ID);
                    }}
                  />
                </Row.CheckboxField>
                <Row.Title>{i18n('StarsReactionShowMeInTopSenders')}</Row.Title>
              </Row>
            </div>
          </PopupElement.Body>
        </PopupElement.Scrollable>
        <PopupElement.Footer>
          <PopupElement.FooterButton
            iconRight="star"
            callback={() => {
              // fire and forget: the popup closes right away, as it did before
              chat.sendReaction({
                sendAsPeerId: sendAsPeerId(),
                message,
                reaction: {_: 'reactionPaid'},
                count: starsCount()
              });
            }}
          >
            <I18nTsx key="PaidReaction.Send" args={['' + starsCount()]} />
          </PopupElement.FooterButton>
        </PopupElement.Footer>
      </PopupElement>
    );
  });
}
