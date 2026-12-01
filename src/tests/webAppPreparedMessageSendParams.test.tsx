import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {ChatType} from '@components/chat/chatType';
import rootScope from '@lib/rootScope';

/**
 * A message a Mini App asks to share goes to the chat the user picks, with that chat's own sending parameters (who it
 * is sent as, its topic, its reply) - never those of whichever chat is on screen once the picked one has opened.
 */

const CHOSEN = -100 as PeerId;
const OTHER = -200 as PeerId;
const CHANNEL = -300 as PeerId;

const mocks = vi.hoisted(() => ({
  share: undefined as () => Promise<boolean>,
  sent: [] as Array<[PeerId, any]>
}));

vi.mock('@components/popups/indexTsx', async() => {
  const {createRoot} = await import('solid-js');
  const Part = (props: any) => props.children;
  const PopupElement = Object.assign((props: any) => props.children, {
    Header: Part,
    Body: Part,
    Footer: Part,
    CloseButton: (): any => null,
    Title: (): any => null,
    FooterButton: (props: any): any => {
      mocks.share = props.callback;
      return null;
    }
  });
  return {default: PopupElement, createPopup: (callback: () => any) => createRoot(callback)};
});
vi.mock('@components/chat/bubbles/bubbleLayout', () => ({BubbleLayout: (): any => null}));
vi.mock('@components/chat/bubbles/fakeBubbles', () => ({FakeBubbles: (): any => null}));
vi.mock('@components/peerTitleTsx', () => ({PeerTitleTsx: (): any => null}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: (): any => null}));
vi.mock('@components/popups/pickUser', () => ({showPickUser2Popup: async() => CHOSEN}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers}));

let showWebAppPreparedMessagePopup: typeof import('@components/popups/webAppPreparedMessage')['default'];

beforeAll(async() => {
  stubBrowserGlobals();
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  ({default: showWebAppPreparedMessagePopup} = await import('@components/popups/webAppPreparedMessage'));
}, 120_000); // * the popup's module graph, the first time it is transformed

beforeEach(() => {
  mocks.sent.length = 0;
  rootScope.managers = {
    appInlineBotsManager: {
      sendInlineResult: async(peerId: PeerId, _botId: BotId, _ids: string, options: any) => {
        mocks.sent.push([peerId, options]);
        return true;
      }
    }
  } as any;
});

/** Shares the message; opening the picked chat leaves `onScreen` on screen. */
async function share(onScreen: PeerId) {
  const chats = {
    [CHOSEN]: {peerId: CHOSEN, type: ChatType.Chat, getMessageSendingParams: () => ({sendAsPeerId: CHANNEL})},
    [OTHER]: {peerId: OTHER, type: ChatType.Chat, getMessageSendingParams: () => ({sendAsPeerId: 42, threadId: 77})}
  };
  let chat: any;
  registerHotReloadGuard({appImManager: {
    setInnerPeer: async() => {
      chat = chats[onScreen];
    },
    get chat() {
      return chat;
    },
    isSamePeer: (a: any, b: any) => a.peerId === b.peerId && a.type === b.type && !a.threadId
  } as any});

  showWebAppPreparedMessagePopup({
    botId: 777 as BotId,
    message: {
      _: 'messages.preparedInlineMessage',
      query_id: '1',
      result: {
        _: 'botInlineResult',
        id: '1',
        type: 'article',
        send_message: {_: 'botInlineMessageText', pFlags: {}, message: 'A shared message'}
      },
      peer_types: [{_: 'inlineQueryPeerTypeChat'}],
      cache_time: 300,
      users: []
    }
  });

  expect(await mocks.share()).toBe(true);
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
