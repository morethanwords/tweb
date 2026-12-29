import {SEND_PAID_WITH_STARS_DELAY} from '@appManagers/constants';
import type {AppManagers} from '@lib/managers';
import useStars, {refreshStars, reserveStars} from '@stores/stars';
import {MOUNT_CLASS_TO} from '@config/debug';
import rootScope from '@lib/rootScope';
import {i18n} from '@lib/langPack';
import noop from '@helpers/noop';

import confirmationPopup from '@components/confirmationPopup';
import wrapPeerTitle from '@components/wrappers/peerTitle';

import showUndoablePaidTooltip, {paidMessagesLangKeys} from '@components/chat/undoablePaidTooltip';
import createPendingUndoableMessage from '@components/chat/pendingUndoableMessage';
import type Chat from '@components/chat/chat';
import {ChatType} from '@components/chat/chatType';
import {useAppState} from '@stores/appState';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import accumulate from '@helpers/array/accumulate';
import type {RepayRequest} from '@appManagers/utils/repayRequestHandler';


type PassedDownArgs = {
  peerId: PeerId;
  messageCount: number;
  starsAmount: number;
};

export enum UserConfirmationResult {
  Skipped,

  Confirmed,
  Rejected
};

export type ConfirmedPaymentResult = {
  starsAmount: number;
  canUndo: boolean;
  // * the stars held back for it in this tab while it can be undone: what it comes to lets go of them here alone
  reservationId?: string;
};

/**
 * `undefined` if no stars are needed, or a PAYMENT_REJECTED symbol if the users cancels the payment / doesn't have enough balance
 */
type PreparedPaymentResult = undefined | typeof PAYMENT_REJECTED | ConfirmedPaymentResult;

/** The person's answer about a price, for a send that comes later */
export type PaymentConfirmation = {result: UserConfirmationResult, starsAmount: number};

const PAYMENT_REJECTED_SYMBOL = Symbol('Payment rejected');
export const PAYMENT_REJECTED: typeof PAYMENT_REJECTED_SYMBOL = PAYMENT_REJECTED_SYMBOL;


export default class PaidMessagesInterceptor {
  private pendingUndoableMessage = createPendingUndoableMessage();
  private pendingPeerId: PeerId | undefined;

  private static MIN_UNDO_SENDING_PARAMS = {
    starsAmount: 100,
    messageCount: 3
  };

  public static PaymentRejectedSymbol: typeof PAYMENT_REJECTED = PAYMENT_REJECTED;

  constructor(private chat: Chat, private managers: AppManagers) {}

  public dispose() {
    this.pendingUndoableMessage.dispose();
  }

  // Read on use, never in a static initializer: that would fetch the balance while the module
  // evaluates — whenever the bundler's chunking happens to load it, possibly before
  // `rootScope.managers` exists.
  private static get starsBalance() {
    return +useStars()();
  }

  /**
   * The starsAmount better be provided by this interceptor and then passed manually to the send method
   * to make sure we don't accidentally send stars in a case that might have not been handled
   */
  public async prepareStarsForPayment(messageCount: number, confirmation?: PaymentConfirmation): Promise<PreparedPaymentResult> {
    const {peerId, starsAmount} = this.chat

    if(!starsAmount) return;

    const totalStarsAmount = messageCount * starsAmount;

    if(!confirmation || confirmation.starsAmount < starsAmount) confirmation = await this.confirmPayment(messageCount);
    const userConfirmation = confirmation.result;
    if(userConfirmation === UserConfirmationResult.Rejected) return PAYMENT_REJECTED;

    // * the tab went to another chat with the batch of the previous one still waiting: its timer is about to be taken over
    if(this.pendingPeerId !== peerId) {
      this.pendingUndoableMessage.sendNow();
    }

    // * the toast with Undo would lie under the stories viewer: a reply there goes at once, as in tdesktop
    const canUndo = this.chat.type !== ChatType.Stories && (
      PaidMessagesInterceptor.canUndoMessageSending({userConfirmation, messageCount, starsAmount}) ||
      !!this.pendingUndoableMessage.messageCount() // Allow undo if there's some pending undoable messages already
    );

    let reservationId: string | undefined;
    if(canUndo)
    {
      reservationId = reserveStars(totalStarsAmount);
      this.pendingUndoableMessage.addReservation(reservationId);

      this.triggerUndoableMessages({peerId, messageCount, starsAmount});
    }

    return {starsAmount, canUndo, reservationId};
  }

  /**
   * Only asks, for what must be kept if the person refuses (a recording not stopped yet): the answer is then given to
   * `prepareStarsForPayment`, whose Undo starts at once
   */
  public async confirmPayment(messageCount: number): Promise<PaymentConfirmation> {
    const {peerId, starsAmount = 0} = this.chat;
    const result = starsAmount ?
      await PaidMessagesInterceptor.checkIfUserReallyWantsToPay({peerId, messageCount, starsAmount, withDontShowAgain: true}) :
      UserConfirmationResult.Skipped;
    return {result, starsAmount};
  }

  public async confirmRepayRequests(requests: RepayRequest[], preparedPaymentResult: ConfirmedPaymentResult | undefined) {
    const managers = bindManagersToSession(this.managers);
    const sent = await Promise.all(requests.map(({id}) => {
      return managers.appMessagesManager.confirmRepayRequest(id, preparedPaymentResult);
    }));

    // The worker accepts only the first confirmation across tabs, and sends no message deleted since: release this tab's reservation for what does not go.
    const unsent = accumulate(requests.map(({messageCount}, i) => messageCount - sent[i]), 0);
    this.takeBackPayment(preparedPaymentResult, unsent);
  }

  public takeBackPayment(preparedPaymentResult: ConfirmedPaymentResult | undefined, messageCount: number) {
    const reservationId = preparedPaymentResult?.reservationId;
    if(messageCount && preparedPaymentResult && reservationId) {
      this.pendingUndoableMessage.takeBack(reservationId, messageCount, messageCount * preparedPaymentResult.starsAmount);
    }
  }

  private static canUndoMessageSending(args: {userConfirmation: UserConfirmationResult, messageCount: number, starsAmount: number}) {
    const {messageCount, starsAmount, userConfirmation} = args;

    if(UserConfirmationResult.Skipped !== userConfirmation) return false;

    return (
      starsAmount >= this.MIN_UNDO_SENDING_PARAMS.starsAmount ||
      messageCount >= this.MIN_UNDO_SENDING_PARAMS.messageCount
    );
  }

  /**
   * The starsAmount better be provided by this interceptor and then passed manually to the send method
   * to make sure we don't accidentally send stars in a case that might have not been handled
   */
  public static async prepareStarsForPayment(args: {messageCount: number, peerId: PeerId}): Promise<PreparedPaymentResult> {
    const {peerId, messageCount} = args;

    const starsAmount = await rootScope.managers.appPeersManager.getStarsAmount(peerId);

    if(!starsAmount) return;

    const userConfirmation = await PaidMessagesInterceptor.checkIfUserReallyWantsToPay({peerId, messageCount, starsAmount, withDontShowAgain: false});

    if(userConfirmation === UserConfirmationResult.Rejected) return PAYMENT_REJECTED;


    return {starsAmount, canUndo: false};
  }

  /**
   * For `messageCount` messages to each of `peerIds` (a chat is named twice when two of its topics are sent to): one
   * question about the whole sum, and a refusal is for all of them, as in the other clients. Those who charge come with
   * what to pay them for a message
   */
  public static async prepareStarsForPeers(
    peerIds: PeerId[],
    managers: AppManagers,
    messageCount = 1
  ): Promise<Map<PeerId, ConfirmedPaymentResult> | typeof PAYMENT_REJECTED> {
    const amounts = await Promise.all(peerIds.map((peerId) => managers.appPeersManager.getStarsAmount(peerId)));
    const payments = new Map<PeerId, ConfirmedPaymentResult>();
    amounts.forEach((starsAmount, idx) => {
      if(starsAmount) payments.set(peerIds[idx], {starsAmount, canUndo: false});
    });

    const paidPeerIds = peerIds.filter((peerId) => payments.has(peerId));
    const totalMessageCount = paidPeerIds.length * messageCount;
    if(payments.size === 1) {
      const [[peerId, {starsAmount}]] = payments;
      const result = await PaidMessagesInterceptor.checkIfUserReallyWantsToPay({peerId, messageCount: totalMessageCount, starsAmount, withDontShowAgain: false});
      if(result === UserConfirmationResult.Rejected) return PAYMENT_REJECTED;
    } else if(payments.size) {
      const totalStarsAmount = accumulate(paidPeerIds.map((peerId) => payments.get(peerId)!.starsAmount * messageCount), 0);

      try {
        await confirmationPopup({
          titleLangKey: 'ConfirmPayment',
          descriptionLangKey: paidPeerIds.every((peerId) => peerId.isUser()) ?
            'PaidMessages.UsersChargeForMessagesWarning' :
            'PaidMessages.ChatsChargeForMessagesWarning',
          descriptionLangArgs: [payments.size, i18n('Stars', [totalStarsAmount]), i18n('messages', [totalMessageCount])],
          button: {
            langKey: 'PaidMessages.PayForMessages',
            langArgs: [totalMessageCount]
          }
        });
      } catch{
        return PAYMENT_REJECTED;
      }

      if(!(await PaidMessagesInterceptor.ensureStars(totalStarsAmount))) return PAYMENT_REJECTED;
    }

    return payments;
  }

  /**
   * For a price already agreed to, as in the other clients: offers to buy the stars that are missing, and what was being
   * sent goes on once they are bought. `peerId` is for the only one paid
   */
  private static async ensureStars(totalStarsAmount: number, peerId?: PeerId) {
    // * NaN is a balance that is not loaded yet
    if(!(PaidMessagesInterceptor.starsBalance >= totalStarsAmount)) {
      await refreshStars();
    }

    // * not known even now: the server will tell
    if(!(PaidMessagesInterceptor.starsBalance < totalStarsAmount)) return true;

    return new Promise<boolean>((resolve) => {
      hotReloadGuard.showStarsPopup({
        itemPrice: totalStarsAmount,
        purpose: peerId ? 'paid_message' : 'paid_messages',
        peerId,
        spendPurposePeerId: peerId,
        onTopup: () => resolve(true),
        onCancel: () => resolve(false)
      });
    });
  }

  private static async checkIfUserReallyWantsToPay({peerId, messageCount, starsAmount, withDontShowAgain}: PassedDownArgs & {withDontShowAgain: boolean}) {
    const managers = bindManagersToSession(rootScope.managers);
    const totalStarsAmount = starsAmount * messageCount;
    const ifEnoughStars = async(result: UserConfirmationResult) => (
      await PaidMessagesInterceptor.ensureStars(totalStarsAmount, peerId) ? result : UserConfirmationResult.Rejected
    );

    let onNotShowAgain = noop;

    if(withDontShowAgain)
    {
      const {trustedPaidMessagePrices = {}} = await managers.appStateManager.getState();
      const shouldShowWarning = !(trustedPaidMessagePrices[peerId] >= starsAmount);

      if(!shouldShowWarning) return ifEnoughStars(UserConfirmationResult.Skipped);

      onNotShowAgain = () => {
        const [, setAppState] = useAppState();
        setAppState('trustedPaidMessagePrices', peerId, starsAmount);
      };
    }

    try
    {
      const dontShowAgain = await confirmationPopup({
        titleLangKey: 'ConfirmPayment',
        descriptionLangKey: messageCount > 1 ?
          'PaidMessages.UserChargesForMultipleMessageWarning' :
          'PaidMessages.UserChargesForOneMessageWarning',
        descriptionLangArgs: [
          await wrapPeerTitle({peerId, onlyFirstName: true}),
          i18n('Stars', [starsAmount]),
          i18n('Stars', [totalStarsAmount]),
          ...(messageCount > 1 ? [messageCount] : [])
        ],
        checkbox: withDontShowAgain ? {
          text: 'DontAskAgain'
        } : undefined,
        button: {
          langKey: 'PaidMessages.PayForMessages',
          langArgs: [messageCount]
        }
      });

      if(withDontShowAgain && dontShowAgain) onNotShowAgain();
    }
    catch
    {
      return UserConfirmationResult.Rejected;
    }

    return ifEnoughStars(UserConfirmationResult.Confirmed);
  }

  private triggerUndoableMessages({peerId, messageCount, starsAmount}: PassedDownArgs) {
    const managers = bindManagersToSession(this.managers);
    this.pendingUndoableMessage.setMessageCount(prev => prev + messageCount);
    this.pendingUndoableMessage.setSendTime(Date.now() + SEND_PAID_WITH_STARS_DELAY);

    if(!this.pendingUndoableMessage.timeoutId) {
      showUndoablePaidTooltip({
        sendTime: this.pendingUndoableMessage.sendTime,
        titleCount: this.pendingUndoableMessage.messageCount,
        subtitleCount: () => this.pendingUndoableMessage.messageCount() * starsAmount,
        onUndo: () => void this.pendingUndoableMessage.abort(),
        ...paidMessagesLangKeys
      });
    }

    this.pendingUndoableMessage.softReset();

    this.pendingUndoableMessage.signal.addEventListener('abort', () => {
      this.managers.appMessagesManager.cancelQueuedPaidMessages(peerId);
      this.pendingUndoableMessage.resetGlobalReserved();
      this.pendingUndoableMessage.reset();
    });

    const send = () => {
      managers.appMessagesManager.sendQueuedPaidMessages(peerId);
      this.pendingUndoableMessage.reset();
    };
    this.pendingPeerId = peerId;
    this.pendingUndoableMessage.setSend(send);
    this.pendingUndoableMessage.timeoutId = self.setTimeout(send, SEND_PAID_WITH_STARS_DELAY);
  }
}

MOUNT_CLASS_TO['PaidMessagesInterceptor'] = PaidMessagesInterceptor;
