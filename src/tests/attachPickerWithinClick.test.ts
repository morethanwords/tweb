// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import apiManagerProxy from '@lib/apiManagerProxy';
import {getMiddleware} from '@helpers/middleware';

const chatId = 5 as ChatId;

// Safari lets a page open the file picker only from the click's own task and its microtasks, and a worker answers in another one
async function pickFile(chat: object) {
  vi.spyOn(apiManagerProxy, 'getChat').mockReturnValue(chat as any);
  const middleware = getMiddleware();
  const fileInput = document.createElement('input');
  const click = vi.spyOn(fileInput, 'click').mockImplementation(() => {});
  const fromWorker = <T>(answer: T) => () => new Promise<T>((resolve) => setTimeout(resolve, 0, answer));
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {peerId: chatId.toPeerId(true)},
    inputValueGeneration: 0,
    getMiddleware: () => middleware.get(),
    getEphemeralSendingSnapshot: (): undefined => undefined,
    getDefaultParamsForSlowModeTooltip: () => ({
      peerId: chatId.toPeerId(true),
      managers: {appChatsManager: {getChat: fromWorker(chat)}},
      emoticonsDropdown: {setIgnoreMouseOut: () => {}}
    }),
    btnSendContainer: {parentElement: document.body},
    fileInput
  });

  let clickHandled = false;
  setTimeout(() => clickHandled = true, 0);
  let openedWithinClick: boolean | undefined;
  click.mockImplementation(() => {openedWithinClick = !clickHandled;});
  await host.openAttachmentPicker(false, true, false);
  host.fileSelectionPromise?.resolve([]);
  middleware.destroy();
  return openedWithinClick;
}

test.each([
  ['a group', {pFlags: {}}],
  ['a group with slow mode, by its admin', {pFlags: {slowmode_enabled: true}, admin_rights: {_: 'chatAdminRights', pFlags: {}}}]
])('the file picker opens within the click in %s', async(_, chat) => {
  expect(await pickFile(chat)).toBe(true);
});
