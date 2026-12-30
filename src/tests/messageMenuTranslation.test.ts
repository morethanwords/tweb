// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatContextMenu from '@components/chat/contextMenu';
import {ChatType} from '@components/chat/chatType';
import {setAppSettingsSilent} from '@stores/appSettings';
import {setAppStateSilent} from '@stores/appState';

const openTranslatePopup = vi.hoisted(() => vi.fn());
vi.mock('@components/popups/translate', () => ({openTranslatePopup}));
vi.mock('@lib/tinyld/detect', async() => {
  const {detect} = await import('tinyld');
  return {default: async(text: string) => detect(text)};
});

async function translateButton(text: string) {
  const peerId = (2).toPeerId(false);
  const chat = {type: ChatType.Chat, selection: {isSelecting: false}, appConfig: {}, peerTranslation: {canTranslate: () => true}};
  const menu = new ChatContextMenu(chat as any, {} as any) as any;
  menu.message = {_: 'message', mid: 45, peerId, fromId: peerId, pFlags: {}, message: text};
  menu.messageLanguage = await menu.getMessageLanguage();
  menu.setButtons();
  const button = menu.buttons.find((item: {text?: string}) => item.text === 'TranslateMessage');
  return (await menu.filterButtons([button]))[0];
}

beforeEach(() => {
  setAppSettingsSilent({translations: {showInMenu: true, doNotTranslate: ['ru']}});
  setAppStateSilent({appConfig: {translations_manual_enabled: 'enabled'}});
});

test('a short reply can be translated even when its language is unknown', async() => {
  const button = await translateButton('Espera');
  expect(button).toBeDefined();
  await button.onClick();
  expect(openTranslatePopup.mock.lastCall?.[0]).toMatchObject({message: {mid: 45, message: 'Espera'}, detectedLanguage: undefined});
});

test('manual translation still respects exclusions, non-letter messages and the menu setting', async() => {
  expect(await translateButton('Пожалуйста, подождите до следующей пятницы.')).toBeUndefined();
  expect(await translateButton('123 👍!')).toBeUndefined();
  setAppStateSilent({appConfig: {translations_manual_enabled: 'disabled'}});
  expect(await translateButton('Espera')).toBeUndefined();
  setAppStateSilent({appConfig: {translations_manual_enabled: 'enabled'}});
  setAppSettingsSilent('translations', 'showInMenu', false);
  expect(await translateButton('Espera')).toBeUndefined();
});
