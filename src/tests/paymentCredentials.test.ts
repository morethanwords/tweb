import {describe, expect, it} from 'vitest';
import getPaymentCredentials from '@components/popups/paymentCredentials';
import type {AccountTmpPassword, PaymentSavedCredentials} from '@layer';

/**
 * The checkout pays with what the user chose: a card entered or picked in it, else the saved card the
 * 2-Step Verification password unlocks. The password stays valid for a minute after it is entered —
 * long enough for the saved card to be declined and another one picked — and must not choose the card.
 */

const saved: PaymentSavedCredentials = {_: 'paymentSavedCredentialsCard', id: 'saved-card', title: '•••• 4242'};
const password: AccountTmpPassword = {_: 'account.tmpPassword', tmp_password: new Uint8Array([1, 2, 3]), valid_until: 0};
const token = {type: 'card', id: 'tok_new'};

describe('What the checkout pays with', () => {
  it('is the saved card, unlocked by the password, when no other card was chosen', () => {
    expect(getPaymentCredentials({card: undefined, token: undefined, savedCredentials: saved, tmpPassword: password})).toEqual({
      _: 'inputPaymentCredentialsSaved',
      id: 'saved-card',
      tmp_password: password.tmp_password
    });
  });

  it('is the card chosen after the password was entered, not the saved one', () => {
    const credentials = getPaymentCredentials({
      card: {title: '•••• 1111', save: true},
      token,
      savedCredentials: saved,
      tmpPassword: password
    });

    expect(credentials).toEqual({
      _: 'inputPaymentCredentials',
      data: {_: 'dataJSON', data: JSON.stringify(token)},
      pFlags: {save: true}
    });
  });

  it('is the entered card when there is no saved one', () => {
    expect(getPaymentCredentials({card: {title: '•••• 1111'}, token, savedCredentials: undefined, tmpPassword: undefined})).toEqual({
      _: 'inputPaymentCredentials',
      data: {_: 'dataJSON', data: JSON.stringify(token)},
      pFlags: {save: undefined}
    });
  });
});
