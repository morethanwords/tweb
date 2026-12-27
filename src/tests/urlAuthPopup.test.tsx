// @vitest-environment ./src/tests/domEnv.ts
import {closePopups} from '@/tests/mocks/popupTimers';
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {toastNew} from '@/tests/mocks/toastSpy';
import apiError from '@/tests/helpers/apiError';
import {startAccountSwitch} from '@/tests/helpers/accountSwitch';
import type {UrlAuthResult} from '@layer';

const mocks = vi.hoisted(() => ({
  confirmationPopup: vi.fn(),
  accountNumbers: [1],
  accountData: {} as any,
  otherManagers: undefined as any,
  pickAccount: undefined as undefined | ((accountNumber: number) => void)
}));

vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
vi.mock('@components/avatarNew', () => ({AvatarNewTsx: (): any => null}));
vi.mock('@components/buttonMenuSelect', () => ({
  ButtonMenuSelect: (props: any): any => {
    mocks.pickAccount = (accountNumber) => {
      props.onValueChange([props.options.find((option: any) => option.accountNumber === accountNumber)]);
    };
    return props.children;
  }
}));
vi.mock('@lib/accounts/accountController', () => ({
  default: {
    getAccounts: async() => mocks.accountNumbers.map((accountNumber) => [accountNumber, mocks.accountData]),
    get: async() => mocks.accountData
  }
}));
vi.mock('@lib/accounts/bindManagersToAccount', async(importOriginal) => ({
  ...await importOriginal<typeof import('@lib/accounts/bindManagersToAccount')>(),
  default: () => mocks.otherManagers
}));

const URL = 'tg://oauth?token=abc';
const OWN_ID = 10 as UserId;
const OTHER_ID = 20 as UserId;

const makeRequest = (request: Partial<UrlAuthResult.urlAuthResultRequest> = {}): UrlAuthResult.urlAuthResultRequest => ({
  _: 'urlAuthResultRequest',
  pFlags: {},
  bot: {_: 'user', id: 7 as BotId, first_name: 'Bot', pFlags: {bot: true}},
  domain: 'example.com',
  ...request
});

const makeManagers = (id: UserId, phone: string, request = makeRequest()) => ({
  appUsersManager: {
    getSelf: vi.fn(async(): Promise<any> => ({_: 'user', id, first_name: 'User ' + id, phone, pFlags: {}})),
    getApiUsers: vi.fn(async(): Promise<any[]> => [{_: 'user', id, first_name: 'User ' + id, phone, pFlags: {}}])
  },
  appSeamlessLoginManager: {
    requestUrlAuth: vi.fn(async(): Promise<UrlAuthResult> => request),
    acceptUrlAuth: vi.fn(async(..._args: any[]): Promise<UrlAuthResult> => ({_: 'urlAuthResultAccepted'})),
    declineUrlAuth: vi.fn(async() => true),
    checkUrlAuthMatchCode: vi.fn(async() => true)
  }
});

function setupOther(request?: UrlAuthResult.urlAuthResultRequest) {
  mocks.accountNumbers = [1, 2];
  return mocks.otherManagers = makeManagers(OTHER_ID, '15550000002', request) as ReturnType<typeof makeManagers>;
}

let showUrlAuthPopup: typeof import('@components/popups/urlAuth')['default'];
let destroyPopups: typeof import('@components/popups/indexTsx')['destroyPopups'];
beforeAll(async() => {
  stubComponentGlobals();
  ({destroyPopups} = await import('@components/popups/indexTsx'));
  ({default: showUrlAuthPopup} = await import('@components/popups/urlAuth'));
}, 120_000); // * the popup's module graph, the first time it is transformed

beforeEach(() => {
  vi.useFakeTimers();
  mocks.accountNumbers = [1];
  mocks.accountData = {};
  mocks.otherManagers = mocks.pickAccount = undefined;
});

afterEach(async() => {
  await closePopups();
  vi.clearAllMocks();
});

// * the popup's frames, and the moment its buttons take no press for (holdPresses)
const settle = () => vi.advanceTimersByTimeAsync(1500);

async function open(
  request: UrlAuthResult.urlAuthResultRequest,
  own = makeManagers(OWN_ID, '15550000001'),
  button?: Parameters<typeof showUrlAuthPopup>[0]['button']
) {
  const login = showUrlAuthPopup({managers: own as any, url: URL, request, button});
  const settled = login.then((value) => ({value}), (error) => ({error}));
  await settle();
  return {login: settled, manager: own.appSeamlessLoginManager};
}

async function press(button: HTMLElement | null | undefined) {
  expect(button).toBeTruthy();
  button!.click();
  await settle();
}

const footerButtons = () => document.querySelectorAll<HTMLElement>('.popup.active .popup-footer-button');
const logIn = () => press(footerButtons()[0]);
const refuse = () => press(footerButtons()[1]);
const pickCode = (code: string) => press(
  Array.from(document.querySelectorAll<HTMLElement>('.popup.active button')).find((button) => button.textContent === code)
);

const WRITE_ALLOWED = 4, MATCH_CODE = 5, SHARE_PHONE = 6;

test('the login goes with the whole link, and without the permission to write nobody gave', async() => {
  const {login, manager} = await open(makeRequest({pFlags: {request_write_access: true}}));
  await logIn();

  expect(manager.acceptUrlAuth).toHaveBeenCalledTimes(1);
  const args = manager.acceptUrlAuth.mock.calls[0];
  expect(args[0]).toBe(URL);
  expect(args[WRITE_ALLOWED]).toBeFalsy();
  expect(args[MATCH_CODE]).toBeUndefined();
  expect(await login).toMatchObject({value: {result: {_: 'urlAuthResultAccepted'}}});
  expect(manager.declineUrlAuth).not.toHaveBeenCalled();
});

test('the code picked after Log In goes with the login', async() => {
  const {manager} = await open(makeRequest({match_codes: ['17', '42']}));
  await logIn();
  expect(manager.acceptUrlAuth).not.toHaveBeenCalled();
  await pickCode('42');

  expect(manager.checkUrlAuthMatchCode).not.toHaveBeenCalled();
  expect(manager.acceptUrlAuth.mock.calls.map((args) => args[MATCH_CODE])).toEqual(['42']);
});

test('a login on its way can no longer be declined', async() => {
  const own = makeManagers(OWN_ID, '15550000001');
  own.appSeamlessLoginManager.acceptUrlAuth.mockReturnValue(new Promise(() => {}));
  await open(makeRequest(), own);
  await logIn();
  expect(footerButtons()[1]).toHaveProperty('disabled', true);
});

test('a button\'s login names the account it is for, with no other to choose', async() => {
  setupOther();
  await open(makeRequest({browser: 'Firefox'}), undefined, {peerId: (7 as BotId).toPeerId(false), mid: 1, buttonId: 2});
  expect(document.querySelector('.popup.active')!.textContent).toContain('User ' + OWN_ID);
  expect(mocks.pickAccount).toBeUndefined();
});

const closeTop = () => press(document.querySelector<HTMLElement>('.popup.active .popup-close'));

describe('a code asked for first', () => {
  const request = makeRequest({pFlags: {match_codes_first: true}, match_codes: ['17', '42']});

  test('is checked, then goes with the login without being asked again', async() => {
    const {manager} = await open(request);
    expect(footerButtons()).toHaveLength(0);
    await pickCode('17');
    expect(manager.checkUrlAuthMatchCode).toHaveBeenCalledWith(URL, '17');

    await logIn();
    expect(manager.acceptUrlAuth.mock.calls.map((args) => args[MATCH_CODE])).toEqual(['17']);
  });

  test('that the server does not take ends the login and says the link is of no use', async() => {
    const own = makeManagers(OWN_ID, '15550000001');
    own.appSeamlessLoginManager.checkUrlAuthMatchCode.mockResolvedValue(false);
    const {login, manager} = await open(request, own);
    await pickCode('17');

    expect(await login).toEqual({value: undefined});
    expect(footerButtons()).toHaveLength(0);
    expect(manager.acceptUrlAuth).not.toHaveBeenCalled();
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'BotAuthLoggedInFailNoDomain'});
  });

  test('and not given is a refusal', async() => {
    const {login, manager} = await open(request);
    await closeTop();

    expect(await login).toEqual({value: undefined});
    expect(manager.declineUrlAuth).toHaveBeenCalledWith(URL);
    expect(manager.checkUrlAuthMatchCode).not.toHaveBeenCalled();
  });
});

describe('the phone number', () => {
  const request = makeRequest({pFlags: {request_phone_number: true}});

  test.each([
    ['is shared once the user agrees', async() => {}, true, false],
    ['is not shared when the user denies it, and the login goes on', async() => {
      throw 'canceled';
    }, undefined, true]
  ])('%s', async(_, answer, shared, withoutPhone) => {
    mocks.confirmationPopup.mockImplementationOnce(answer);
    const {login, manager} = await open(request);
    await logIn();

    expect(manager.acceptUrlAuth.mock.calls.map((args) => args[SHARE_PHONE])).toEqual([shared]);
    expect(await login).toMatchObject({value: {withoutPhone}});
  });

  test('is not given away by Enter, which the passcode screen above lets through', async() => {
    mocks.confirmationPopup.mockRejectedValueOnce('closed');
    await open(request);
    await logIn();

    expect(mocks.confirmationPopup.mock.calls[0][0].btnConfirmOnEnter()).toBeUndefined();
  });

  test('left unanswered sends nothing', async() => {
    mocks.confirmationPopup.mockRejectedValueOnce('closed');
    const {manager} = await open(request);
    await logIn();

    expect(manager.acceptUrlAuth).not.toHaveBeenCalled();
    expect(footerButtons()).toHaveLength(2);
  });

  test('is not asked about by a service that did not ask', async() => {
    const {manager} = await open(makeRequest());
    await logIn();

    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(manager.acceptUrlAuth.mock.calls[0][SHARE_PHONE]).toBeUndefined();
  });
});

describe('a refusal', () => {
  test.each([
    ['by its button', () => refuse()],
    ['by closing the window', () => closeTop()]
  ])('%s is told to the server', async(_, act) => {
    const {login, manager} = await open(makeRequest());
    await act();

    expect(await login).toEqual({value: undefined});
    expect(manager.declineUrlAuth).toHaveBeenCalledTimes(1);
    expect(manager.declineUrlAuth).toHaveBeenCalledWith(URL);
    expect(manager.acceptUrlAuth).not.toHaveBeenCalled();
  });

  test('of a button\'s login is its Decline alone, and says so to its opener', async() => {
    const button = {peerId: (7 as BotId).toPeerId(false), mid: 1, buttonId: 2};
    const closed = await open(makeRequest(), undefined, button);
    await closeTop();
    expect(await closed.login).toEqual({value: undefined});
    expect(closed.manager.declineUrlAuth).not.toHaveBeenCalled();

    const declined = await open(makeRequest(), undefined, button);
    await refuse();
    expect(await declined.login).toEqual({value: 'declined'});
    expect(declined.manager.declineUrlAuth).toHaveBeenCalledTimes(1);
  });

  test('is not what a switch to another account is', async() => {
    const {manager} = await open(makeRequest());
    startAccountSwitch();
    destroyPopups();

    expect(manager.declineUrlAuth).not.toHaveBeenCalled();
  });
});

describe('the account the link is meant for', () => {
  const request = makeRequest({user_id_hint: OTHER_ID});

  test('is asked for its own request and logs in', async() => {
    const other = setupOther(makeRequest({match_codes: ['88']}));
    const {manager} = await open(request);
    expect(other.appSeamlessLoginManager.requestUrlAuth.mock.calls[0]).toEqual([URL, undefined, undefined, undefined]);
    await logIn();
    await pickCode('88');

    expect(other.appSeamlessLoginManager.acceptUrlAuth).toHaveBeenCalledTimes(1);
    expect(manager.acceptUrlAuth).not.toHaveBeenCalled();
  });

  test('not opened here yet logs in all the same, named as its sign-in has it', async() => {
    const other = setupOther();
    mocks.accountData = {userId: OTHER_ID, firstName: 'Kept', lastName: 'Name'};
    other.appUsersManager.getSelf.mockResolvedValue(undefined);
    const {manager} = await open(request);
    expect(document.querySelector('.popup.active')!.textContent).toContain('Kept Name');
    await logIn();

    expect(other.appSeamlessLoginManager.acceptUrlAuth).toHaveBeenCalledTimes(1);
    expect(manager.acceptUrlAuth).not.toHaveBeenCalled();
  });

  test('of which nothing but the id is kept is named by it', async() => {
    setupOther();
    mocks.accountData = {userId: OTHER_ID};
    mocks.otherManagers.appUsersManager.getSelf.mockResolvedValue(undefined);
    await open(request);
    expect(document.querySelector('.popup.active')!.textContent).toContain('' + OTHER_ID);
  });

  test('kept without its number shows the number it is about to give', async() => {
    const other = setupOther(makeRequest({pFlags: {request_phone_number: true}}));
    mocks.accountData = {userId: OTHER_ID};
    other.appUsersManager.getSelf.mockResolvedValue(undefined);
    await open(request);
    mocks.confirmationPopup.mockResolvedValueOnce(undefined);
    await logIn();

    expect(mocks.confirmationPopup.mock.calls[0][0].descriptionLangArgs[1].textContent).toContain('0000');
    expect(other.appSeamlessLoginManager.acceptUrlAuth.mock.calls.map((args) => args[SHARE_PHONE])).toEqual([true]);
  });

  test('taken by the server at once still asks the user', async() => {
    const other = setupOther();
    other.appSeamlessLoginManager.requestUrlAuth.mockResolvedValue({_: 'urlAuthResultAccepted'});
    const {manager} = await open(request);
    expect(footerButtons()).toHaveLength(2);
    await logIn();
    expect(manager.acceptUrlAuth).toHaveBeenCalledTimes(1);
  });

  test('not signed in here leaves the login to the account on screen', async() => {
    const {manager} = await open(request);
    await logIn();
    expect(manager.acceptUrlAuth).toHaveBeenCalledTimes(1);
  });

  test('finding the link expired ends the login', async() => {
    const other = setupOther();
    other.appSeamlessLoginManager.requestUrlAuth.mockRejectedValue(apiError('URL_EXPIRED'));
    const {login} = await open(request);

    expect(await login).toMatchObject({error: {type: 'URL_EXPIRED'}});
    expect(footerButtons()).toHaveLength(0);
  });
});

test('picking an account the server takes at once logs nobody in', async() => {
  const other = setupOther();
  other.appSeamlessLoginManager.requestUrlAuth.mockResolvedValue({_: 'urlAuthResultAccepted'});
  await open(makeRequest());
  mocks.pickAccount!(2);
  await settle();
  expect(footerButtons()).toHaveLength(2);
});

test('another account picked in the window is asked for its own request and logs in by it', async() => {
  const other = setupOther(makeRequest({pFlags: {request_phone_number: true}}));
  const {manager} = await open(makeRequest());
  expect(other.appSeamlessLoginManager.requestUrlAuth).not.toHaveBeenCalled();
  mocks.pickAccount!(2);
  await settle();
  expect(other.appSeamlessLoginManager.requestUrlAuth).toHaveBeenCalledTimes(1);

  mocks.confirmationPopup.mockResolvedValueOnce(undefined);
  await logIn();
  expect(other.appSeamlessLoginManager.acceptUrlAuth.mock.calls.map((args) => args[SHARE_PHONE])).toEqual([true]);
  expect(manager.acceptUrlAuth).not.toHaveBeenCalled();
});
