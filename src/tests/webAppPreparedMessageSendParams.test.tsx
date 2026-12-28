// @vitest-environment ./src/tests/domEnv.ts
import {popupElement} from '@/tests/mocks/popupElement';
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {ChatType} from '@components/chat/chatType';
import {makePreparedInlineMessage} from '@components/popupSandbox/fixtures';
import rootScope from '@lib/rootScope';

const CHOSEN = -100 as PeerId;
const OTHER = -200 as PeerId;
const CHANNEL = -300 as PeerId;

const mocks = vi.hoisted(() => ({
  sent: [] as Array<[PeerId, any]>,
  prepareStarsForPayment: vi.fn(),
  PAYMENT_REJECTED: Symbol('rejected')
}));

vi.mock('@components/chat/bubbles/bubbleLayout', () => ({BubbleLayout: (): any => null}));
vi.mock('@components/chat/bubbles/fakeBubbles', () => ({FakeBubbles: (): any => null}));
vi.mock('@components/peerTitleTsx', () => ({PeerTitleTsx: (): any => null}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: (): any => null}));
vi.mock('@components/popups/pickUser', () => ({showPickUser2Popup: async() => CHOSEN}));
vi.mock('@components/chat/paidMessagesInterceptor', () => ({
  default: {prepareStarsForPayment: mocks.prepareStarsForPayment},
  PAYMENT_REJECTED: mocks.PAYMENT_REJECTED
}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers}));

let showWebAppPreparedMessagePopup: typeof import('@components/popups/webAppPreparedMessage')['default'];

beforeAll(async() => {
  stubComponentGlobals();
  ({default: showWebAppPreparedMessagePopup} = await import('@components/popups/webAppPreparedMessage'));
}, 120_000); // * the popup's module graph, the first time it is transformed

beforeEach(() => {
  mocks.sent.length = 0;
  mocks.prepareStarsForPayment.mockReset().mockResolvedValue(undefined);
  rootScope.managers = {
    appInlineBotsManager: {
      sendInlineResult: async(peerId: PeerId, _botId: BotId, _ids: string, options: any) => {
        mocks.sent.push([peerId, options]);
        return true;
      }
    }
  } as any;
});

async function pressShare(onScreen: PeerId, onFinish?: (error?: string) => void) {
  const chats = {
    [CHOSEN]: {peerId: CHOSEN, type: ChatType.Chat, getMessageSendingParams: () => ({sendAsPeerId: CHANNEL})},
    [OTHER]: {peerId: OTHER, type: ChatType.Chat, getMessageSendingParams: () => ({sendAsPeerId: 42, threadId: 77})}
  };
  let chat: any;
  const setInnerPeer = vi.fn(async() => {
    chat = chats[onScreen];
  });
  registerHotReloadGuard({appImManager: {
    setInnerPeer,
    get chat() {
      return chat;
    },
    isSamePeer: (a: any, b: any) => a.peerId === b.peerId && a.type === b.type && !a.threadId
  } as any});

  showWebAppPreparedMessagePopup({
    botId: 777 as BotId,
    onFinish,
    message: makePreparedInlineMessage(
      {send_message: {_: 'botInlineMessageText', pFlags: {}, message: 'A shared message'}},
      [{_: 'inlineQueryPeerTypeChat'}]
    )
  });

  return {sent: await popupElement.footerButton.callback(), setInnerPeer};
}

async function share(onScreen: PeerId) {
  expect((await pressShare(onScreen)).sent).toBe(true);
  expect(mocks.sent.map(([peerId]) => peerId)).toEqual([CHOSEN]);
  return mocks.sent[0][1];
}

test('the picked chat\'s own sending parameters go with it', async() => {
  const options = await share(CHOSEN);
  expect(options.sendAsPeerId).toBe(CHANNEL);
});

test('another chat on screen once the picked one opened lends it nothing', async() => {
  const options = await share(OTHER);
  expect(options.sendAsPeerId).toBeUndefined();
  expect(options.threadId).toBeUndefined();
});

test('a chat that charges for messages gets it with the confirmed price', async() => {
  const payment = {starsAmount: 50, canUndo: false};
  mocks.prepareStarsForPayment.mockResolvedValue(payment);
  const options = await share(CHOSEN);
  expect(mocks.prepareStarsForPayment.mock.calls).toEqual([[{messageCount: 1, peerId: CHOSEN}]]);
  expect(options.confirmedPaymentResult).toBe(payment);
});

test('a declined price sends nothing, opens no chat and leaves the popup to pick another', async() => {
  mocks.prepareStarsForPayment.mockResolvedValue(mocks.PAYMENT_REJECTED);
  const onFinish = vi.fn();
  const {sent, setInnerPeer} = await pressShare(CHOSEN, onFinish);
  expect(sent).toBe(false);
  expect(setInnerPeer).not.toHaveBeenCalled();
  expect(mocks.sent).toEqual([]);
  expect(onFinish).not.toHaveBeenCalled();
});
