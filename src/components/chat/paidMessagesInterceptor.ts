import {SEND_PAID_WITH_STARS_DELAY} from '@appManagers/constants';
import type {AppManagers} from '@lib/managers';
import useStars, {reserveStars} from '@stores/stars';
import {MOUNT_CLASS_TO} from '@config/debug';
import rootScope from '@lib/rootScope';
import {i18n} from '@lib/langPack';
import noop from '@helpers/noop';

import confirmationPopup from '@components/confirmationPopup';
import wrapPeerTitle from '@components/wrappers/peerTitle';

import showUndoablePaidTooltip, {paidMessagesLangKeys} from '@components/chat/undoablePaidTooltip';
import createPendingUndoableMessage from '@components/chat/pendingUndoableMessage';
import type Chat from '@components/chat/chat';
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

enum UserConfirmationResult {
  /**
   * In case 'Don't show again' was checked previously
   */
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

const PAYMENT_REJECTED_SYMBOL = Symbol('Payment rejected');
export const PAYMENT_REJECTED: typeof PAYMENT_REJECTED_SYMBOL = PAYMENT_REJECTED_SYMBOL;


export default class PaidMessagesInterceptor {
  private pendingUndoableMessage = createPendingUndoableMessage();

  /**
   * Mininum required params to make the message(s) undoable
   *
   * (Editable through global class attached to the window)
   */
  private static MIN_UNDO_SENDING_PARAMS = {
    starsAmount: 100,
    messageCount: 3
  };
  // private static MIN_UNDO_SENDING_PARAMS = {
  //   starsAmount: 2,
  //   messageCount: 3
  // };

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
  public async prepareStarsForPayment(messageCount: number): Promise<PreparedPaymentResult> {
    const {peerId, starsAmount} = this.chat

    if(!starsAmount) return;

    const totalStarsAmount = messageCount * starsAmount;

    if(PaidMessagesInterceptor.starsBalance < totalStarsAmount)
    {
      this.pendingUndoableMessage.abort();
      hotReloadGuard.showStarsPopup({spendPurposePeerId: peerId});
      return PAYMENT_REJECTED;
    }

    const userConfirmation = await PaidMessagesInterceptor.checkIfUserReallyWantsToPay({peerId, messageCount, starsAmount, withDontShowAgain: true});
    if(userConfirmation === UserConfirmationResult.Rejected) return PAYMENT_REJECTED;

    const canUndo = (
      PaidMessagesInterceptor.canUndoMessageSending({userConfirmation, messageCount, starsAmount}) ||
      !!this.pendingUndoableMessage.messageCount() // Allow undo if there's some pending undoable messages already
    );

    let reservationId: string;
    if(canUndo)
    {
      reservationId = reserveStars(totalStarsAmount);
      this.pendingUndoableMessage.addReservation(reservationId);

      this.triggerUndoableMessages({peerId, messageCount, starsAmount});
    }

    return {starsAmount, canUndo, reservationId};
  }

  /**
   * Repay requests (`RepayRequest`) confirmed with the payment prepared for them. The worker sends each once, for the
   * tab of the account that confirmed it first: what was held back here for one another tab sent is let go
   */
  public async confirmRepayRequests(requests: RepayRequest[], preparedPaymentResult: ConfirmedPaymentResult) {
    const managers = bindManagersToSession(this.managers);
    const confirmed = await Promise.all(requests.map(({id}) => {
      return managers.appMessagesManager.confirmRepayRequest(id, preparedPaymentResult);
    }));

    const unsent = accumulate(requests.map(({messageCount}, i) => confirmed[i] ? 0 : messageCount), 0);
    this.takeBackPayment(preparedPaymentResult, unsent);
  }

  /**
   * A payment prepared for `messageCount` messages that this tab is not sending after all: what was held back here for
   * them is let go, and the batch to undo no longer counts them
   */
  public takeBackPayment(preparedPaymentResult: ConfirmedPaymentResult | undefined, messageCount: number) {
    const reservationId = preparedPaymentResult?.reservationId;
    if(messageCount && reservationId) {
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
   * Static method - to be used outside a chat instance
   *
   * The starsAmount better be provided by this interceptor and then passed manually to the send method
   * to make sure we don't accidentally send stars in a case that might have not been handled
   */
  public static async prepareStarsForPayment(args: {messageCount: number, peerId: PeerId}): Promise<PreparedPaymentResult> {
    const {peerId, messageCount} = args;

    const starsAmount = await rootScope.managers.appPeersManager.getStarsAmount(peerId);

    if(!starsAmount) return;

    const totalStarsAmount = messageCount * starsAmount;

    if(PaidMessagesInterceptor.starsBalance < totalStarsAmount)
    {
      hotReloadGuard.showStarsPopup({spendPurposePeerId: peerId});
      return PAYMENT_REJECTED;
    }

    const userConfirmation = await PaidMessagesInterceptor.checkIfUserReallyWantsToPay({peerId, messageCount, starsAmount, withDontShowAgain: false});

    if(userConfirmation === UserConfirmationResult.Rejected) return PAYMENT_REJECTED;


    return {starsAmount, canUndo: false};
  }

  private static async checkIfUserReallyWantsToPay({peerId, messageCount, starsAmount, withDontShowAgain}: PassedDownArgs & {withDontShowAgain: boolean}) {
    const totalStarsAmount = starsAmount * messageCount;

    let onNotShowAgain = noop;

    if(withDontShowAgain)
    {
      const {dontShowPaidMessageWarningFor = []} = await rootScope.managers.appStateManager.getState();
      const shouldShowWarning = !dontShowPaidMessageWarningFor.includes(peerId);

      if(!shouldShowWarning) return UserConfirmationResult.Skipped;

      onNotShowAgain = () => {
        const [, setAppState] = useAppState();
        setAppState('dontShowPaidMessageWarningFor', [...dontShowPaidMessageWarningFor, peerId]);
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

    return UserConfirmationResult.Confirmed;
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

    this.pendingUndoableMessage.timeoutId = self.setTimeout(() => {
      managers.appMessagesManager.sendQueuedPaidMessages(peerId);
      this.pendingUndoableMessage.reset();
    }, SEND_PAID_WITH_STARS_DELAY);
  }
}

MOUNT_CLASS_TO['PaidMessagesInterceptor'] = PaidMessagesInterceptor;
