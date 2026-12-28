import {beforeEach, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/tooManyAttempts', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({
  default: vi.fn(async({peerId, accountNumber}: {peerId: PeerId, accountNumber: number}) => `user ${peerId} of ${accountNumber}`)
}));

import toastCallRequestError from '@components/call/requestError';
import {toastNew} from '@components/toast';

const call = {interlocutorUserId: 5 as UserId, accountNumber: 2 as const};

beforeEach(() => {
  vi.mocked(toastNew).mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

it.each([
  ['USER_PRIVACY_RESTRICTED', {langPackKey: 'Call.PrivacyErrorMessage', langPackArguments: ['user 5 of 2']}],
  ['PARTICIPANT_VERSION_OUTDATED', {langPackKey: 'VoipPeerIncompatible', langPackArguments: ['user 5 of 2']}],
  ['INTERNAL_SERVER_ERROR', {langPackKey: 'Error.AnError'}]
] as const)('says why a call refused with %s ended', async(type, options) => {
  toastCallRequestError(call, {type} as unknown as ApiError);
  await vi.waitFor(() => expect(vi.mocked(toastNew).mock.calls).toEqual([[options]]));
});

it.each([
  'CALL_ALREADY_ACCEPTED',
  'CALL_ALREADY_DECLINED'
] as const)('says nothing of a call taken or declined elsewhere (%s)', async(type) => {
  toastCallRequestError(call, {type} as ApiError);
  await Promise.resolve();
  expect(toastNew).not.toHaveBeenCalled();
});
