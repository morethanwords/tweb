// Every vector is under AES_CBC_SUBTLE_MIN_BYTES, so shipped code runs them on aes-js; this forces them onto Web Crypto.

import {expect, it, vi} from 'vitest';
import {aesCbcDecrypt, aesCbcDecryptSubtle, aesCbcEncrypt, aesCbcEncryptSubtle} from '../crypto';
import {describeMessageEncryptionVectors} from './messageEncryptionVectorSuite';

vi.mock('../crypto', async(importOriginal) => {
  const actual = await importOriginal<typeof import('../crypto')>();
  return {
    ...actual,
    aesCbcEncrypt: actual.aesCbcEncryptSubtle,
    aesCbcDecrypt: actual.aesCbcDecryptSubtle
  };
});

it('routes AES-CBC through Web Crypto', () => {
  expect(aesCbcEncrypt).toBe(aesCbcEncryptSubtle);
  expect(aesCbcDecrypt).toBe(aesCbcDecryptSubtle);
});

describeMessageEncryptionVectors('MessageEncryption known-answer vectors — Web Crypto AES');
