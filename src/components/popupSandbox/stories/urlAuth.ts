import type {UrlAuthResult} from '@layer';
import noop from '@helpers/noop';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import rootScope from '@lib/rootScope';
import {defineStories} from '../registry';
import type {ManagerHandlers} from '../mockManagers';
import {botUser} from '../fixtures';

const managers: ManagerHandlers = {
  appSeamlessLoginManager: {
    checkUrlAuthMatchCode: () => true,
    acceptUrlAuth: () => ({_: 'urlAuthResultAccepted'}),
    declineUrlAuth: () => true
  }
};

const openLogin = async(request: Partial<UrlAuthResult.urlAuthResultRequest> & Pick<UrlAuthResult.urlAuthResultRequest, 'bot'>) => {
  const sessionManagers = bindManagersToSession(rootScope.managers);
  const {default: showUrlAuthPopup} = await import('@components/popups/urlAuth');
  void showUrlAuthPopup({
    managers: sessionManagers,
    url: 'tg://oauth?token=sandbox',
    request: {
      _: 'urlAuthResultRequest',
      pFlags: {},
      domain: 'example.com',
      browser: 'Firefox 140',
      platform: 'Windows',
      ip: '192.0.2.10',
      region: 'Lisbon, Portugal',
      ...request
    }
  }).catch(noop);
};

defineStories('Login confirmation', [
  {
    id: 'urlAuth/site',
    title: 'Log in to a site that also wants to write',
    fixtureOnly: true,
    managers,
    open: () => openLogin({bot: botUser, pFlags: {request_write_access: true}})
  },
  {
    id: 'urlAuth/app',
    title: 'Log in to an unverified app: emoji and phone number asked after Log In',
    fixtureOnly: true,
    managers,
    open: () => openLogin({
      bot: botUser,
      pFlags: {is_app: true, request_phone_number: true},
      match_codes: ['🐳', '🍓', '🚀']
    })
  },
  {
    id: 'urlAuth/codeFirst',
    title: 'Code from the login screen, before the confirmation',
    fixtureOnly: true,
    managers,
    open: () => openLogin({
      bot: botUser,
      pFlags: {match_codes_first: true},
      match_codes: ['17', '42', '88']
    })
  }
]);

// * the popup itself is loaded when a story opens it, so the stories can be replaced in place
if(import.meta.hot) import.meta.hot.accept();
