/*
 * A Mini App calls its bot's methods (web_app_invoke_custom_method) through the worker every tab and account
 * shares. At most 128 of its calls are unanswered at once; the rest wait in the tab and go, in the order they
 * came, as answers come. Those that are still waiting when the app is closed or reloads are not made.
 */

import '@helpers/peerIdPolyfill';
import {importWebApp, MINI_APP_BOT_ID as BOT_ID, openWebApp, webAppBridge} from '@/tests/mocks/webAppBridge';
import deferred from '@/tests/helpers/deferred';
import pause from '@helpers/schedulers/pause';

const LIMIT = 128;

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

function openMiniApp() {
  const answers: Array<ReturnType<typeof deferred<any>>> = [];
  const invokeWebViewCustomMethod = vi.fn((_botId: BotId, _method: string, _params: any) => {
    const answer = deferred<any>();
    answers.push(answer);
    return answer.promise;
  });

  const webApp = openWebApp(WebApp, BOT_ID, {appAttachMenuBotsManager: {invokeWebViewCustomMethod}});

  const call = (count: number) => {
    for(let i = 0; i < count; ++i) {
      webAppBridge.listeners.web_app_invoke_custom_method({req_id: 'r' + i, method: 'getStorageKeys', params: {n: i}});
    }
  };

  const answered = () => webAppBridge.dispatched.filter(({type}) => type === 'custom_method_invoked').map(({data}) => data.req_id);
  return {webApp, invokeWebViewCustomMethod, answers, call, answered};
}

test('no more than 128 calls are unanswered at once, the rest go in order as answers come', async() => {
  const {invokeWebViewCustomMethod, answers, call, answered} = openMiniApp();

  call(300);
  await pause(0);
  expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT);

  answers[0].resolve({_: 'dataJSON', data: '1'});
  await pause(0);
  expect(answered()).toEqual(['r0']);
  expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT + 1);
  expect(invokeWebViewCustomMethod.mock.calls[LIMIT][2]).toEqual({n: LIMIT});

  // * a refused call frees its place as well
  answers[1].reject({type: 'METHOD_INVALID'});
  await pause(0);
  expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT + 2);

  for(let i = 2; i < 300; ++i) {
    answers[i].resolve({_: 'dataJSON', data: '1'});
    await pause(0);
  }

  expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(300);
  expect(invokeWebViewCustomMethod.mock.calls.map(([, , params]) => params.n)).toEqual([...Array(300).keys()]);
  expect(answered()).toHaveLength(300);
});

test('calls still waiting when the app reloads itself are not made', async() => {
  const {invokeWebViewCustomMethod, answers, call} = openMiniApp();

  call(200);
  await pause(0);
  expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT);

  webAppBridge.listeners.iframe_will_reload();
  for(const answer of answers) {
    answer.resolve({_: 'dataJSON', data: '1'});
  }

  await pause(0);
  expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT);
});

test('calls still waiting when the app is closed are not made', async() => {
  const {webApp, invokeWebViewCustomMethod, answers, call} = openMiniApp();

  call(200);
  await pause(0);
  expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT);

  webApp.destroyed = true;
  for(const answer of answers) {
    answer.resolve({_: 'dataJSON', data: '1'});
  }

  await pause(0);
  expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT);
});
