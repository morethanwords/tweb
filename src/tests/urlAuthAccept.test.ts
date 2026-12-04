/*
 * A login button (keyboardButtonUrlAuth) the user agrees to log in with opens its link whatever the server answers to
 * the agreement, as tdesktop's UrlAuthBox does (boxes/url_auth_box.cpp): the link the login gave, else the button's
 * own - when the server refuses, or asks the same question again - and nothing for an account left meanwhile.
 * A login that gives no link opens nothing: agreed to, it says the user is logged in (Android's OAuthSheet,
 * tdesktop's toast); taken without asking, it is just done (tdesktop's url_auth_box).
 */

import {toastNew} from '@/tests/mocks/toastSpy';
import '@/tests/mocks/chatInputIntegrationUi';

const mocks = vi.hoisted(() => ({
  confirmationPopup: vi.fn(),
  safeWindowOpen: vi.fn()
}));

vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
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

// * a login done: the link it gives, and one that gives none; and the server's answer of no login to offer
const LOGGED_IN_URL = 'https://example.com/logged-in';
const loggedIn = async(): Promise<UrlAuthResult> => ({_: 'urlAuthResultAccepted', url: LOGGED_IN_URL});
const loggedInNoLink = async(): Promise<UrlAuthResult> => ({_: 'urlAuthResultAccepted'});
const noLogin = async(): Promise<UrlAuthResult> => ({_: 'urlAuthResultDefault'});

// * a press of the login button, and the login link of the same address
const BUTTON = {peerId: PEER_ID, mid: 1, buttonId: 2, url: URL};
const LINK = {url: URL};

const prototype = AppImManager.prototype as any;

// * the login the button asks for is answered by `requestUrlAuth`, the user's agreement to it - if there is one to
// * give - by `acceptUrlAuth`
function makeHost(requestUrlAuth: () => Promise<UrlAuthResult>, acceptUrlAuth?: () => Promise<UrlAuthResult>) {
  return {
    managers: {
      appSeamlessLoginManager: {
        requestUrlAuth: vi.fn(requestUrlAuth),
        ...(acceptUrlAuth && {acceptUrlAuth: vi.fn(acceptUrlAuth)})
      }
    }
  };
}

const pressButton = (host: ReturnType<typeof makeHost>, button: object = BUTTON) => {
  return prototype.handleUrlAuth.call(host, button);
};

// * the login the user agreed to; asked again, they would cancel it
async function logIn(acceptUrlAuth: () => Promise<UrlAuthResult>, button = BUTTON) {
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
    // * a host reads left to right in a right-to-left sentence too
    expect(domain.dir).toBe('ltr');
  });

  test.each([
    // * tdesktop's url_auth_box: a login with no link said to have gone through only when the server took it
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

// * a login button the server has no login to offer for - its default answer, or a refusal - is a link whose address the
// * user has not seen: it opens as a link button does (createUrlButtonAnchor), asked about first unless the server vouches
// * for its host (tdesktop's HiddenUrlClickHandler::Open, boxes/url_auth_box.cpp). The anchor it is opened by is looked
// * at, not followed: its question is the app's handler, which the anchor's onclick reaches only in a browser
describe('a login button with no login to offer', () => {
  const clicked: HTMLAnchorElement[] = [];
  const connected: boolean[] = [];
  let click: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    clicked.length = connected.length = 0;
    click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
      // * where it is when clicked: in the document, for its listeners
      clicked.push(this);
      connected.push(this.isConnected);
    });
  });
  afterEach(() => {
    click.mockRestore();
  });

  // * a press of the login button (or of its link) the server answers with `requestUrlAuth`, asked nothing
  const press = async(requestUrlAuth: () => Promise<UrlAuthResult>, button: object = BUTTON) => {
    await pressButton(makeHost(requestUrlAuth), button);
    await pause(0);
  };

  // * the one anchor its link was opened by: of the button's address, clicked in the document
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

  // * the question's Open clicks a copy of the link in the document, where links of url_auth domains are taken for a
  // * login: one whose login has been asked about opens, not asked about again and again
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

    // * a link of the domain nobody asked about yet still is
    const link = document.createElement('a');
    link.href = URL;
    document.body.append(link);
    link.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
    link.remove();
    expect(host.handleUrlAuth).toHaveBeenCalledWith({url: URL});
  });

  // * a host the server vouches for (`whitelisted_domains`) opens as a link button's does: nothing is asked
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

  // * a login the server takes without asking: a login link (`{url}`) as a login button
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
