// @vitest-environment ./src/tests/domEnv.ts
const mocks = vi.hoisted(() => ({toast: vi.fn(), toastNew: vi.fn()}));
vi.mock('@components/toast', () => mocks);
// the plural forms need a language pack applied
vi.mock('@components/wrappers/wrapDuration', () => ({wrapWaitDuration: (seconds: number) => `${seconds / 60} min`}));
vi.mock('@lib/accounts/getCurrentAccount', () => ({getManagersSession: (): undefined => undefined, isSessionLeaving: () => false}));

import toastError from '@components/toastError';
import I18n from '@lib/langPack';
import langSign from '@/langSign';
import {makeLangPackString} from '@/tests/helpers/localLangPack';

const error = (type: string, code: number) => ({type, code}) as ApiError;

describe('toastError', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    I18n.strings.set('Login.Code.TooManyAttempts', makeLangPackString('Login.Code.TooManyAttempts', langSign['Login.Code.TooManyAttempts']));
  });

  it('leaves a 406 to the server, which explains it in a message of its own', () => {
    toastError(error('CHANNEL_PRIVATE', 406), 'test');

    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  it('tells of the 406 the client makes up when the network returned nothing', () => {
    toastError(error('NETWORK_BAD_RESPONSE', 406), 'test');

    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'Error.AnError'});
  });

  it('leaves the two paragraphs about a user who must be a mutual contact on for longer', () => {
    toastError(error('USER_NOT_MUTUAL_CONTACT', 400), 'test', undefined, 'InviteToGroupError');

    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'InviteToGroupError', duration: 10000});
  });

  it('names the time to wait after too many tries', () => {
    toastError(error('FLOOD_WAIT_720', 420), 'test');

    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect((mocks.toast.mock.calls[0][0] as HTMLElement).textContent).toContain('12 min');
  });

  it('tells of any other failure, one without an error too, in the generic words', () => {
    toastError(error('CHAT_INVALID', 400), 'test');
    toastError(undefined, 'test');

    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.toastNew.mock.calls).toEqual([[{langPackKey: 'Error.AnError'}], [{langPackKey: 'Error.AnError'}]]);
  });
});
