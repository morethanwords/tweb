import toastError from '@components/toastError';
import paymentErrorLangKey from '@components/popups/paymentErrorLangKey';

/** A form that did not open: says why when the refusal is a known one */
export default function toastPaymentError(err: ApiError, label: string, managers: object) {
  toastError(err, label, managers, err.type === 'SLUG_INVALID' ? 'PaymentInvoiceLinkInvalid' : paymentErrorLangKey(err.type));
}
