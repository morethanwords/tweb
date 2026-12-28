// @vitest-environment ./src/tests/domEnv.ts
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import deferred from '@/tests/helpers/deferred';
import {getMiddleware} from '@helpers/middleware';
import {ONE_WEEK} from '@helpers/date';

const showPopup = vi.hoisted(() => vi.fn());
vi.mock('@components/sidebarLeft/tabs/autoDeleteMessages/customTimePopup', () => ({default: showPopup}));

const PEER_ID = (10).toPeerId(false);
const OTHER_PEER_ID = (11).toPeerId(false);

let Chat: typeof import('@components/chat/chat').default;

beforeAll(async() => {
  await loadChatBubbles();
  Chat = (await import('@components/chat/chat')).default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

beforeEach(() => showPopup.mockClear());

function openPopup() {
  const dialog = deferred<{ttl_period?: number}>();
  const setAutoDeletePeriodFor = vi.fn();
  const middlewareHelper = getMiddleware();
  const appImManager: {chat?: unknown} = {};
  const chat: any = appImManager.chat = Object.assign(Object.create(Chat.prototype), {
    appImManager,
    middlewareHelper,
    peerId: PEER_ID,
    isBroadcast: false,
    managers: {
      dialogsStorage: {getDialogOnly: () => dialog.promise},
      appPrivacyManager: {setAutoDeletePeriodFor}
    }
  });

  const opened: Promise<void> = chat.openAutoDeleteMessagesCustomTimePopup();
  return {
    setAutoDeletePeriodFor,
    load: () => {
      dialog.resolve({});
      return opened;
    },
    // * what `Chat.setPeer` does first
    goToOtherPeer: () => {
      chat.peerId = OTHER_PEER_ID;
      middlewareHelper.clean();
    },
    openChatOnTop: () => appImManager.chat = {middlewareHelper: getMiddleware()}
  };
}

test('the auto-delete time chosen goes to the chat its popup was opened from', async() => {
  const {load, goToOtherPeer, setAutoDeletePeriodFor} = openPopup();
  await load();
  expect(showPopup).toHaveBeenCalledTimes(1);

  goToOtherPeer();
  showPopup.mock.calls[0][0].onFinish(ONE_WEEK);
  expect(setAutoDeletePeriodFor).toHaveBeenCalledTimes(1);
  expect(setAutoDeletePeriodFor).toHaveBeenCalledWith(PEER_ID, ONE_WEEK);
});

test.each(['goToOtherPeer', 'openChatOnTop'] as const)('the auto-delete popup does not come up over another chat (%s)', async(leave) => {
  const popup = openPopup();
  popup[leave]();
  await popup.load();
  expect(showPopup).not.toHaveBeenCalled();
});
