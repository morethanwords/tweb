import {ConfirmedPaymentResult} from '@components/chat/paidMessagesInterceptor';
import assumeType from '@helpers/assumeType';
import safeAssign from '@helpers/object/safeAssign';

import {MessageSendingParams} from '@appManagers/appMessagesManager';
import type {RootScope} from '@lib/rootScope';

import type {ApiManager} from '@appManagers/apiManager';
import type {ApiUpdatesManager} from '@appManagers/apiUpdatesManager';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';


const INSUFFICIENT_STARS_FOR_MESSAGE_PREFIX = 'ALLOW_PAYMENT_REQUIRED_';


type InvokeApiArgs = Parameters<ApiManager['invokeApi']>;

type ConstructorArgs = {
  rootScope: RootScope;
  apiUpdatesManager: ApiUpdatesManager;
};

type HandleErrorArgs = {
  error: ApiError;
  messageCount: number;
  repayCallback: RepayRequestCallback;
  /** Whether the refused send was to clear the draft */
  clearDraft?: boolean;
  paidStars?: number;
  reservationId?: string;
  /** `false` for one whose files did not upload, or that has no message in the chat to send again from */
  canResend?: boolean;
};

export type RepayRequest = {
  id: number;
  messageCount: number;
};

/** Of messages refused together, those not deleted since are sent: returns how many */
type RepayRequestCallback = (args: Pick<MessageSendingParams, 'confirmedPaymentResult' | 'clearServerDraft'> & {clearDraft: false}) => number | void;

type ApiErrorWithInvokeArgs = ApiError & {
  invokeApiArgs?: InvokeApiArgs;
};


export default class RepayRequestHandler {
  private rootScope: RootScope;
  private apiUpdatesManager: ApiUpdatesManager;

  private repayRequestsSeed = 0;
  private repayRequests = new Map<number, (args: Pick<MessageSendingParams, 'confirmedPaymentResult'>) => number>();

  constructor(args: ConstructorArgs) {
    safeAssign(this, args);
  }

  public static canHandleError(error: ApiError) {
    return error.code === 403 && error.type?.startsWith(INSUFFICIENT_STARS_FOR_MESSAGE_PREFIX);
  }

  public static attachInvokeArgsToError(error: ApiError, invokeApiArgs: InvokeApiArgs): ApiErrorWithInvokeArgs  {
    return {
      ...error,
      invokeApiArgs: invokeApiArgs
    };
  }

  public tryRegisterRequest({error, messageCount, repayCallback, clearDraft, paidStars, reservationId, canResend = true}: HandleErrorArgs) {
    assumeType<ApiErrorWithInvokeArgs>(error);

    const isPaymentAsked = RepayRequestHandler.canHandleError(error) && !!error.invokeApiArgs;
    if(!isPaymentAsked && reservationId && paidStars) {
      // * nothing was paid, and the tab is not asked to pay again (which lets go of them itself): the stars it held
      // * back for the send are the user's again (a send that held none back lets go of nothing)
      this.apiUpdatesManager.releaseReservedStars(reservationId, paidStars);
    }

    // * one that may have gone would be a second message, paid for twice: RANDOM_ID_DUPLICATE answers a copy of a request that has reached the server, and an error with no type or a NETWORK_ one is ours, made of its answer
    if(!isPaymentAsked && (!canResend || !error.type || /DUPLICATE|^NETWORK_/.test(error.type))) {
      return;
    }

    const requestId = ++this.repayRequestsSeed;
    // * the first send emptied the composer: what is in it by now is the next message, and only the server may still keep the old draft
    this.repayRequests.set(requestId, (override) => repayCallback({...override, clearDraft: false, clearServerDraft: clearDraft}) ?? messageCount);

    if(isPaymentAsked) {
      this.rootScope.dispatchEvent('insufficent_stars_for_message', {
        messageCount,
        requestId,
        invokeApiArgs: error.invokeApiArgs!,
        reservedStars: reservationId ? paidStars : undefined,
        reservationId
      });
    }

    return {
      id: requestId,
      messageCount
    };
  }

  private removeRepayRequest(requestId: number) {
    this.repayRequests.delete(requestId) &&
    this.rootScope.dispatchEvent('fulfill_repaid_message', {requestId});
  }

  /** Returns how many messages are sent again: none once another tab has confirmed or cancelled it */
  public confirmRepayRequest(requestId: number, confirmedPaymentResult: ConfirmedPaymentResult | undefined) {
    const repayCallback = this.repayRequests.get(requestId);
    if(!repayCallback) {
      return 0;
    }

    this.removeRepayRequest(requestId);
    return repayCallback({confirmedPaymentResult});
  }

  public cancelRepayRequest(requestId: number) {
    this.removeRepayRequest(requestId);
  }
}
