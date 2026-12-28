// @vitest-environment ./src/tests/domEnv.ts
import {toastNew} from '@/tests/mocks/toastSpy';
import '@/tests/mocks/appImManagerUi';

const mocks = vi.hoisted(() => ({
  confirmationPopup: vi.fn(),
  safeWindowOpen: vi.fn(),
  showUrlAuthPopup: vi.fn()
}));

vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
vi.mock('@components/popups/urlAuth', () => ({default: mocks.showUrlAuthPopup}));
vi.mock('@helpers/dom/safeWindowOpen', () => ({default: mocks.safeWindowOpen}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));

import {AppImManager} from '@lib/appImManager';
import '@helpers/peerIdPolyfill';
import type {UrlAuthResult} from '@layer';
import pause from '@helpers/schedulers/pause';
import {setAppStateSilent} from '@stores/appState';
import {startAccountSwitch} from '@/tests/helpers/accountSwitch';

const URL = 'https://example.com/login';
const BOT_ID = 7 as BotId;
const PEER_ID = BOT_ID.toPeerId(false);

const request: UrlAuthResult.urlAuthResultRequest = {
  _: 'urlAuthResultRequest',
  pFlags: {},
  bot: {_: 'user', id: BOT_ID, pFlags: {bot: true}} as any,
  domain: 'example.com'
};

const LOGGED_IN_URL = 'https://example.com/logged-in';
const loggedIn = async(): Promise<UrlAuthResult> => ({_: 'urlAuthResultAccepted', url: LOGGED_IN_URL});
const loggedInNoLink = async(): Promise<UrlAuthResult> => ({_: 'urlAuthResultAccepted'});
const noLogin = async(): Promise<UrlAuthResult> => ({_: 'urlAuthResultDefault'});

const BUTTON = {peerId: PEER_ID, mid: 1, buttonId: 2, url: URL};
const LINK = {url: URL};

const prototype = AppImManager.prototype as any;

function makeHost(requestUrlAuth: () => Promise<UrlAuthResult>, acceptUrlAuth?: () => Promise<UrlAuthResult>) {
  return {
    managers: {
      appSeamlessLoginManager: {
        requestUrlAuth: vi.fn(requestUrlAuth),
        declineUrlAuth: vi.fn(async() => true),
        ...(acceptUrlAuth && {acceptUrlAuth: vi.fn(acceptUrlAuth)})
      }
    }
  };
}

const pressButton = (host: ReturnType<typeof makeHost>, button: object = BUTTON) => {
  return prototype.handleUrlAuth.call(host, button);
};

async function logIn(acceptUrlAuth: () => Promise<UrlAuthResult>, button: object = BUTTON) {
  const host = makeHost(async() => request, acceptUrlAuth);
  mocks.confirmationPopup.mockResolvedValueOnce([true, false]).mockRejectedValue(new Error('cancelled'));
  await pressButton(host, button);
  await vi.waitFor(() => expect(host.managers.appSeamlessLoginManager.acceptUrlAuth).toHaveBeenCalled());
  await pause(0);
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('a login button the user agreed to', () => {
  test('opens the link the login gave', async() => {
    await logIn(loggedIn);

    expect(mocks.safeWindowOpen).toHaveBeenCalledWith(LOGGED_IN_URL);
  });

  test('opens its own link when the server refuses the login', async() => {
    await logIn(async() => {
      throw {type: 'URL_INVALID'};
    });

    expect(mocks.safeWindowOpen).toHaveBeenCalledWith(URL);
  });

  test.each([
    ['refuses it', async(): Promise<UrlAuthResult> => {
      throw {type: 'URL_INVALID'};
    }],
    ['has none to offer any more', noLogin],
    ['asks again', async() => request]
  ])('of a link does not open the site when the server %s, and says so', async(_, acceptUrlAuth) => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    await logIn(acceptUrlAuth, LINK);

    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  test('opens its own link when the server asks again, instead of asking the user again', async() => {
    await logIn(async() => request);

    expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);
    expect(mocks.safeWindowOpen).toHaveBeenCalledWith(URL);
  });

  test('opens nothing for an account left meanwhile', async() => {
    await logIn(async() => {
      throw {type: 'MIDDLEWARE'};
    });

    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
  });

  test('that gives no link opens nothing and says the user is logged in to the site', async() => {
    await logIn(loggedInNoLink);

    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
    expect(toastNew).toHaveBeenCalledTimes(1);
    const [{langPackKey, langPackArguments}] = toastNew.mock.calls[0];
    expect(langPackKey).toBe('BotAuthLoggedInSuccess');
    const domain = langPackArguments[0] as HTMLElement;
    expect(domain.textContent).toBe('example.com');
    expect(domain.dir).toBe('ltr');
  });

  test.each([
    ['of no link of its own that the server does not take opens nothing and says nothing of a login', noLogin, {...BUTTON, url: ''}],
    ['that gives no link while the tab switches to another account says nothing over that one', () => {
      startAccountSwitch();
      return loggedInNoLink();
    }, BUTTON]
  ])('%s', async(_, acceptUrlAuth, button) => {
    await logIn(acceptUrlAuth, button);

    expect(toastNew).not.toHaveBeenCalled();
    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
  });
});

describe('a login button with no login to offer', () => {
  const clicked: HTMLAnchorElement[] = [];
  const connected: boolean[] = [];
  let click: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    clicked.length = connected.length = 0;
    click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
      clicked.push(this);
      connected.push(this.isConnected);
    });
  });
  afterEach(() => {
    click.mockRestore();
  });

  const press = async(requestUrlAuth: () => Promise<UrlAuthResult>, button: object = BUTTON) => {
    await pressButton(makeHost(requestUrlAuth), button);
    await pause(0);
  };

  const openedBy = () => {
    expect(clicked).toHaveLength(1);
    expect(clicked[0].href).toBe(URL);
    expect(connected).toEqual([true]);
    return clicked[0];
  };

  test.each([
    ['the server has none for it', noLogin],
    ['the server refuses', async(): Promise<UrlAuthResult> => {
      throw {type: 'URL_INVALID'};
    }]
  ])('asks before opening its link when %s', async(_, requestUrlAuth) => {
    await press(requestUrlAuth);

    const anchor = openedBy();
    expect(anchor.getAttribute('onclick')).toBe('showMaskedAlert(this)');
    expect(anchor.isConnected).toBe(false);
    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
  });

  test('opens, once asked about, without its login asked about again', async() => {
    const {default: apiManagerProxy} = await import('@lib/apiManagerProxy');
    (apiManagerProxy as any).getAppConfig = vi.fn(async() => ({url_auth_domains: ['example.com']}));
    const host = {
      managers: {apiManager: {getConfig: vi.fn(async() => ({}))}},
      handleUrlAuth: vi.fn(),
      clickIfSponsoredMessage: vi.fn()
    };
    prototype.handleAutologinDomains.call(host);
    await pause(0);

    await press(noLogin);
    click.mockRestore();
    const copy = clicked[0].cloneNode(true) as HTMLAnchorElement;
    copy.removeAttribute('onclick');
    document.body.append(copy);
    copy.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
    copy.remove();
    expect(host.handleUrlAuth).not.toHaveBeenCalled();

    const link = document.createElement('a');
    link.href = URL;
    document.body.append(link);
    link.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
    link.remove();
    expect(host.handleUrlAuth).toHaveBeenCalledWith({url: URL});
  });

  test('opens a link of a host the server vouches for without asking', async() => {
    setAppStateSilent('appConfig', {whitelisted_domains: ['example.com']} as any);
    try {
      await press(noLogin);
    } finally {
      setAppStateSilent('appConfig', {} as any);
    }

    expect(openedBy().getAttribute('onclick')).toBeNull();
  });

  test('opens nothing for an account left meanwhile', async() => {
    await press(async() => {
      throw {type: 'MIDDLEWARE'};
    });

    expect(clicked).toHaveLength(0);
    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
  });

  const PRESSES = [['a login button', BUTTON], ['a login link', LINK]] as const;

  test.each(PRESSES)('%s opens the link a login it needs no question for gave, as it is', async(_, button) => {
    await press(loggedIn, button);

    expect(mocks.safeWindowOpen).toHaveBeenCalledWith(LOGGED_IN_URL);
    expect(clicked).toHaveLength(0);
  });

  test.each(PRESSES)('%s opens nothing and asks nothing for a login it needs no question for that gave no link', async(_, button) => {
    await press(loggedInNoLink, button);

    expect(clicked).toHaveLength(0);
    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
    expect(toastNew).not.toHaveBeenCalled();
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
  });
});

test('a login button pressed without the login refuses it and opens its own link', async() => {
  const host = makeHost(async() => request, loggedIn);
  const {declineUrlAuth} = host.managers.appSeamlessLoginManager;
  mocks.confirmationPopup.mockResolvedValueOnce([false, false]);
  await pressButton(host);
  await vi.waitFor(() => expect(mocks.safeWindowOpen).toHaveBeenCalledWith(URL));

  expect(declineUrlAuth).toHaveBeenCalledWith(URL);
  expect(host.managers.appSeamlessLoginManager.acceptUrlAuth).not.toHaveBeenCalled();
});

test('a login button whose link has expired says so and opens nothing', async() => {
  await logIn(async() => {
    throw {type: 'URL_EXPIRED'};
  });

  expect(toastNew).toHaveBeenCalledWith({langPackKey: 'BotAuthLoggedInFailNoDomain'});
  expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
});

describe('a button whose login needs the login window', () => {
  const ask = async(outcome: () => Promise<any>) => {
    mocks.showUrlAuthPopup.mockImplementationOnce(outcome);
    await pressButton(makeHost(async() => ({...request, match_codes: ['1', '2']})));
    await vi.waitFor(() => expect(mocks.showUrlAuthPopup).toHaveBeenCalled());
    await pause(0);
  };

  test('says a refused login failed instead of opening the site', async() => {
    await ask(async() => {
      throw {type: 'MATCH_CODE_INVALID'};
    });
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
  });

  test('declined opens its own link', async() => {
    await ask(async() => 'declined');
    expect(mocks.safeWindowOpen).toHaveBeenCalledWith(URL);
  });
});

test.each([
  ['a link is a refusal', LINK, 1],
  ['a button is nothing', BUTTON, 0]
])('closing the question of %s', async(_, target, times) => {
  const host = makeHost(async() => request);
  const {declineUrlAuth} = host.managers.appSeamlessLoginManager;
  mocks.confirmationPopup.mockRejectedValueOnce(undefined);
  await pressButton(host, target);
  await vi.waitFor(() => expect(mocks.confirmationPopup).toHaveBeenCalled());
  await pause(0);
  expect(declineUrlAuth).toHaveBeenCalledTimes(times);
  expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
});

describe('a link that confirms a login', () => {
  const OAUTH_URL = 'tg://oauth?token=a%2Bb&x=1';
  const LINKS = [
    [OAUTH_URL, OAUTH_URL],
    ['tg://resolve?domain=oauth&startapp=abc', 'tg://resolve?domain=oauth&startapp=abc'],
    ['https://t.me/oauth?startapp=abc', 'tg://resolve?domain=oauth&startapp=abc']
  ];

  const launch = async(url: string, requestUrlAuth: () => Promise<UrlAuthResult>) => {
    const host = {
      ...makeHost(requestUrlAuth),
      handleUrlAuth: prototype.handleUrlAuth,
      openUrl: vi.fn()
    };
    prototype.openLaunchUrl.call(host, url);
    await pause(0);
    return host;
  };

  test.each(LINKS)('%s asks for nothing from inside the app', async(url) => {
    const host = makeHost(async() => request);
    await pressButton(host, {url});
    await pressButton(host, {...BUTTON, url});

    expect(host.managers.appSeamlessLoginManager.requestUrlAuth).not.toHaveBeenCalled();
  });

  test.each(LINKS)('%s the app is opened with is sent whole and confirmed in the login window', async(url, sent) => {
    mocks.showUrlAuthPopup.mockResolvedValueOnce(undefined);
    const host = await launch(url, async() => request);

    expect(host.managers.appSeamlessLoginManager.requestUrlAuth.mock.calls).toEqual([[sent, undefined, undefined, undefined]]);
    await vi.waitFor(() => expect(mocks.showUrlAuthPopup).toHaveBeenCalledTimes(1));
    expect(mocks.showUrlAuthPopup.mock.calls[0][0]).toMatchObject({url: sent, request});
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(host.openUrl).not.toHaveBeenCalled();
  });

  test.each([
    'tg://resolve?domain=telegram',
    'tg://resolve?domain=oauth',
    'https://t.me/telegram?startapp=abc',
    'https://example.com/oauth?startapp=abc'
  ])('%s is not one', async(url) => {
    const host = await launch(url, async() => request);

    expect(host.openUrl).toHaveBeenCalledWith(url);
    expect(host.managers.appSeamlessLoginManager.requestUrlAuth).not.toHaveBeenCalled();
  });

  test.each([
    ['URL_EXPIRED', 'BotAuthLoggedInFailNoDomain'],
    ['INPUT_METHOD_INVALID_1', 'Error.AnError']
  ])('refused with %s says so and opens nothing', async(type, langPackKey) => {
    await launch(OAUTH_URL, async() => {
      throw {type};
    });

    expect(toastNew).toHaveBeenCalledWith({langPackKey});
    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
  });

  test('says when the number was not given', async() => {
    const name = document.createElement('b');
    mocks.showUrlAuthPopup.mockResolvedValueOnce({result: {_: 'urlAuthResultAccepted'}, name, withoutPhone: true});
    await launch(OAUTH_URL, async() => request);
    await vi.waitFor(() => expect(toastNew).toHaveBeenCalled());

    expect(toastNew).toHaveBeenCalledWith({
      langPackKey: 'BotAuthLoggedInSuccessWithoutPhoneNumber',
      langPackArguments: [name]
    });
  });
});
