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
  paidStars: number;
  // * the stars held back for it in the tab that confirmed it, if any (ConfirmedPaymentResult)
  reservationId: string;
};

export type RepayRequest = {
  id: number;
  messageCount: number;
};

type RepayRequestCallback = (args: Pick<MessageSendingParams, 'confirmedPaymentResult'>) => void;

type ApiErrorWithInvokeArgs = ApiError & {
  invokeApiArgs: InvokeApiArgs;
};


export default class RepayRequestHandler {
  private rootScope: RootScope;
  private apiUpdatesManager: ApiUpdatesManager;

  private repayRequestsSeed = 0;
  private repayRequests = new Map<number, RepayRequestCallback>();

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

  public tryRegisterRequest({error, messageCount, repayCallback, paidStars, reservationId}: HandleErrorArgs) {
    assumeType<ApiErrorWithInvokeArgs>(error);

    const requiredStars = RepayRequestHandler.canHandleError(error) && error.invokeApiArgs ?
      +error.type.replace(INSUFFICIENT_STARS_FOR_MESSAGE_PREFIX, '') :
      NaN;
    if(isNaN(requiredStars)) {
      // * nothing was paid, and the tab is not asked to pay again (which lets go of them itself): the stars it held
      // * back for the send are the user's again (a send that held none back lets go of nothing)
      this.apiUpdatesManager.releaseReservedStars(reservationId, paidStars);
      return;
    }

    const requestId = ++this.repayRequestsSeed;
    this.repayRequests.set(requestId, repayCallback);

    this.rootScope.dispatchEvent('insufficent_stars_for_message', {
      messageCount,
      requestId,
      invokeApiArgs: error.invokeApiArgs,
      reservedStars: reservationId ? paidStars : undefined,
      reservationId
    });

    return {
      id: requestId,
      messageCount
    };
  }

  private removeRepayRequest(requestId: number) {
    this.repayRequests.delete(requestId) &&
    this.rootScope.dispatchEvent('fulfill_repaid_message', {requestId});
  }

  /**
   * Sends the request again, paid as confirmed: once, for the first tab of the account to confirm it. Whether this
   * confirmation was the one - a tab whose was not lets go of what it held back for it
   */
  public confirmRepayRequest(requestId: number, confirmedPaymentResult: ConfirmedPaymentResult) {
    const repayCallback = this.repayRequests.get(requestId);
    if(!repayCallback) {
      return false;
    }

    this.removeRepayRequest(requestId);
    repayCallback({confirmedPaymentResult});
    return true;
  }

  public cancelRepayRequest(requestId: number) {
    this.removeRepayRequest(requestId);
  }
}
