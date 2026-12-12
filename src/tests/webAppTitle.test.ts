import '@helpers/peerIdPolyfill';
import {BotApp} from '@layer';
import {importWebApp, MINI_APP_BOT_ID as BOT_ID, openWebApp} from '@/tests/mocks/webAppBridge';
import noop from '@helpers/noop';

const BOT_NAME = 'Shop Bot';
const APP_NAME = 'Daily Quiz';
const MENU_NAME = 'Shop';

vi.mock('@helpers/themeController', () => ({default: {isNight: () => false, getThemeParamsForWebView: () => ({})}}));
vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => BOT_NAME}));
vi.mock('@components/wrappers/peerTitle', async() => {
  const {textSpan} = await import('@/tests/helpers/domMocks');
  return {default: async() => Object.assign(textSpan(BOT_NAME), {dir: 'auto'})};
});

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

const namedApp = (title: string) => ({_: 'botApp', id: '1', title, short_name: 'quiz'} as BotApp.botApp);

test.each([
  ['a named app, by its own name', {webViewOptions: {app: namedApp(APP_NAME)}}, APP_NAME],
  ['a named app with no name, by the bot\'s name', {webViewOptions: {app: namedApp('')}}, BOT_NAME],
  [
    'a named app with no name of a bot in the attachment menu, by the bot\'s name',
    {webViewOptions: {app: namedApp('')}, attachMenuBot: {bot_id: BOT_ID, short_name: MENU_NAME}},
    BOT_NAME
  ],
  ['the bot\'s main app, by the bot\'s name', {}, BOT_NAME],
  ['an app from the attachment menu, by the menu\'s name', {attachMenuBot: {bot_id: BOT_ID, short_name: MENU_NAME}}, MENU_NAME]
])('%s', async(_, fields, title) => {
  expect(await openWebApp(WebApp, BOT_ID, {}, fields).getTitle(true)).toBe(title);
});

test('a named app\'s title in its header is in a direction of its own, as a bot\'s name is', async() => {
  const title = await openWebApp(WebApp, BOT_ID, {}, {webViewOptions: {app: namedApp(APP_NAME)}}).getTitle(false) as HTMLElement;

  expect(title.textContent).toBe(APP_NAME);
  expect(title.getAttribute('dir')).toBe('auto');
});

describe('the frame of a mini app', () => {
  const initWith = async(plainTitle?: string) => {
    const webApp = openWebApp(WebApp, BOT_ID, {appAttachMenuBotsManager: {getAttachMenuBot: async(): Promise<void> => {}}}, {
      webViewOptions: {app: namedApp(APP_NAME)},
      header: document.createElement('div'),
      title: document.createElement('div'),
      body: document.createElement('div'),
      listenerSetter: {add: () => noop},
      getBotInfo: async() => ({}),
      setBodyColor: noop,
      setHeaderColor: noop
    });
    const getTitle = vi.spyOn(webApp, 'getTitle');
    await webApp.init(() => {}, plainTitle);
    return {frame: webApp.body.querySelector('iframe'), titlesAsked: getTitle.mock.calls.map(([plain]) => plain)};
  };

  test('is named by the title its opener hands over, not looked up again', async() => {
    const {frame, titlesAsked} = await initWith('Quiz from the tab');
    expect(frame.title).toBe('Quiz from the tab');
    expect(titlesAsked).not.toContain(true);
  });

  test('is named by its own title when its opener has none', async() => {
    const {frame} = await initWith();
    expect(frame.title).toBe(APP_NAME);
  });
});
