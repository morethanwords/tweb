// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {constructWebApp, importWebApp, MINI_APP_BOT_ID, webAppBridge} from '@/tests/mocks/webAppBridge';

const mocks = vi.hoisted(() => ({toastError: vi.fn()}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

beforeEach(() => mocks.toastError.mockClear());

function openCheck(notifyAgeVerified: () => Promise<void>, username = 'agebot', forCheck = true) {
  const webApp = constructWebApp(WebApp, {botId: MINI_APP_BOT_ID}, {
    apiManager: {getAppConfig: async() => ({verify_age_bot_username: 'AgeBot', verify_age_min: 18})},
    appPeersManager: {getPeerActiveUsernames: async() => [username]},
    appPrivacyManager: {notifyAgeVerified}
  });
  const steps: string[] = [];
  if(forCheck) webApp.onAgeVerified = () => steps.push('verified');
  webApp.forceHide = () => steps.push('closed');
  return steps;
}

test('a passed check closes the app at once, and opens what is hidden once the server has agreed', async() => {
  let agree!: () => void;
  const notifyAgeVerified = vi.fn(() => new Promise<void>((resolve) => agree = resolve));
  const steps = openCheck(notifyAgeVerified);
  webAppBridge.listeners.web_app_verify_age({passed: true, age: 20});
  expect(steps).toEqual(['closed']);
  await vi.waitFor(() => expect(notifyAgeVerified).toHaveBeenCalledOnce());
  expect(steps).toEqual(['closed']);

  agree();
  await vi.waitFor(() => expect(steps).toEqual(['closed', 'verified']));
});

test('a refusal of the server is said, and verifies nothing', async() => {
  const steps = openCheck(() => Promise.reject(new Error('refused')));
  webAppBridge.listeners.web_app_verify_age({passed: true, age: 20});
  await vi.waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1));
  expect(steps).not.toContain('verified');
});

test.each([
  ['a bot that is not the one of the check', {passed: true, age: 20}, 'otherbot'],
  ['an age under the least one', {passed: true, age: 17}, 'agebot'],
  ['a check not passed', {passed: false, age: 20}, 'agebot']
])('%s verifies nothing', async(_, event, username) => {
  const notifyAgeVerified = vi.fn(async() => {});
  const steps = openCheck(notifyAgeVerified, username);
  await webAppBridge.listeners.web_app_verify_age(event);
  expect(steps).not.toContain('verified');
  expect(notifyAgeVerified).not.toHaveBeenCalled();
});

test('an app opened for something else is not closed by it', async() => {
  const steps = openCheck(async() => {}, 'agebot', false);
  await webAppBridge.listeners.web_app_verify_age({passed: true, age: 20});
  expect(steps).toEqual([]);
});
