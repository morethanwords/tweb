import {expect, it} from 'vitest';
import {getInputPasskeyCredential} from '@appManagers/utils/account/getInputPasskeyResponse';

const base64url = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64url');
const id = base64url(Uint8Array.of(0xfb, 0xff, 1, 2, 3, 4, 5));
const authenticator = new Uint8Array(37).fill(0xff);
const signature = new Uint8Array(72).fill(0xfb);
const handle = '2:9876543210';

function convert(response: AuthenticatorAttestationResponseJSON | AuthenticatorAssertionResponseJSON) {
  const json = {type: 'public-key', id, rawId: id, clientExtensionResults: {}, response};
  return getInputPasskeyCredential({toJSON: () => json} as PublicKeyCredential);
}

it('registers the entire attestation and preserves the exact client JSON', () => {
  const clientData = '{"type":"webauthn.create", "challenge":"AQID", "origin":"https://web.telegram.org"}';
  const attestation = new Uint8Array(256).fill(0xfb);
  attestation.set([0xff, 0], 254);

  expect(convert({
    clientDataJSON: base64url(clientData),
    authenticatorData: base64url(authenticator),
    attestationObject: base64url(attestation),
    publicKeyAlgorithm: -7,
    transports: ['internal']
  })).toEqual({
    _: 'inputPasskeyCredentialPublicKey',
    id,
    raw_id: id,
    response: {
      _: 'inputPasskeyResponseRegister',
      client_data: {_: 'dataJSON', data: clientData},
      attestation_data: attestation
    }
  });
});

const clientData = '{"type":"webauthn.get", "challenge":"BAUG", "origin":"https://web.telegram.org"}';
const assertion = {
  clientDataJSON: base64url(clientData),
  authenticatorData: base64url(authenticator),
  signature: base64url(signature)
};

it('keeps login bytes distinct and decodes the DC and user ID', () => {
  expect(convert({...assertion, userHandle: base64url(handle)})).toEqual({
    _: 'inputPasskeyCredentialPublicKey',
    id,
    raw_id: id,
    response: {
      _: 'inputPasskeyResponseLogin',
      client_data: {_: 'dataJSON', data: clientData},
      authenticator_data: authenticator,
      signature,
      user_handle: handle
    }
  });
});

it('sends an empty string when the browser omits the user handle', () => {
  expect(convert(assertion).response).toHaveProperty('user_handle', '');
});

it('keeps an explicitly empty user handle as a string', () => {
  expect(convert({...assertion, userHandle: ''}).response).toHaveProperty('user_handle', '');
});
