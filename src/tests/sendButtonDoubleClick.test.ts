// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';

const startActive = vi.fn();
vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

function setup() {
  const input = new (ChatInput as any)({type: ChatType.Chat}, {}, {});
  let isEmpty = false;
  startActive.mockClear();
  Object.assign(input, {
    recordingController: {
      consumeLongPressSuppression: () => false,
      hasAnyRecorder: () => true,
      startActive
    },
    isSendHeldByDictation: () => false,
    isInputEmpty: () => isEmpty,
    sendMessage: vi.fn(() => {
      isEmpty = true;
    })
  });
  const click = (detail: number) => input.onBtnSendClick(new MouseEvent('click', {detail}));
  return {input, click, setEmpty: () => isEmpty = true};
}

test('a double click on Send sends the message and records nothing', () => {
  const {input, click} = setup();

  click(1);
  click(2);

  expect(input.sendMessage).toHaveBeenCalledTimes(1);
  expect(startActive).not.toHaveBeenCalled();
});

test.each([0, 1])('a press on the empty field records (detail %i)', (detail) => {
  const {click, setEmpty} = setup();
  setEmpty();

  click(detail);

  expect(startActive).toHaveBeenCalledTimes(1);
});
