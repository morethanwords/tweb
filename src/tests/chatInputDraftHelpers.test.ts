// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import type {MessageEntity} from '@layer';
import {draftMessage} from '@/tests/helpers/drafts';
import {installLocalStrings} from '@/tests/helpers/localLangPack';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

beforeAll(() => installLocalStrings());

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  const getWebPage = vi.fn(async(url: string) => ({_: 'webPage', id: '1', pFlags: {}, url}));
  const menuItem = () => ({element: document.createElement('div')});
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {
      type: ChatType.Chat,
      peerId: 42,
      container: document.createElement('div'),
      canSend: async() => true,
      bubbles: {canForward: () => true}
    },
    lastUrl: '',
    messageEditingGeneration: 0,
    managers: {appWebPagesManager: {getWebPage}},
    replyElements: {replyInAnother: menuItem(), doNotReply: menuItem(), doNotQuote: menuItem()},
    btnSuggestPost: document.createElement('button'),
    canShowSuggestPostButton: () => false,
    inputState: {set: noop},
    updateKeyboardPlaceholder: noop,
    updateEphemeralComposer: noop,
    center: noop,
    setCurrentHover: noop,
    saveDraftDebounced: vi.fn(),
    setTopInfo: ({type, callerFunc}: {type: string, callerFunc: () => void}) => {
      if(type === 'webpage') return;
      host.clearHelper(type, true);
      host.helperType = type;
      host.helperFunc = callerFunc;
    }
  }) as any;
  const read = async(text: string) => {
    const entities: MessageEntity[] = [{_: 'messageEntityUrl', offset: 0, length: text.length}];
    host.processWebPage(text, entities);
    await flush();
  };
  return {host, getWebPage, read};
}

test.each([
  ['before the text', true],
  ['after the text', false]
])('a draft\'s closed link preview stays closed till the link is another one, its reply set %s', async(_, replyFirst) => {
  const {host, getWebPage, read} = setup();
  const link = 'https://telegram.org';
  host.noWebPage = true;
  if(replyFirst) host.clearHelper('reply', true);
  host.processingDraftMessage = draftMessage({message: link, pFlags: {no_webpage: true}});
  await read(link);
  host.processingDraftMessage = undefined;
  if(!replyFirst) host.clearHelper('reply', true);
  await read(link);
  expect(getWebPage).not.toHaveBeenCalled();
  expect(host.noWebPage).toBe(true);

  await read('https://web.telegram.org');
  expect(getWebPage).toHaveBeenCalledExactlyOnceWith('https://web.telegram.org');
  expect(host.noWebPage).toBeUndefined();
  expect(host.willSendWebPage).toMatchObject({url: 'https://web.telegram.org'});
});

test('a preview closed in a draft put back stays closed as the text goes on, whatever the page calls itself', async() => {
  const {host, getWebPage, read} = setup();
  const link = 'https://telegram.org';
  host.processingDraftMessage = draftMessage({
    message: link,
    media: {_: 'inputMediaWebPage', pFlags: {}, url: `${link}/`}
  });
  await read(link);
  host.processingDraftMessage = undefined;
  expect(host.willSendWebPage).toMatchObject({url: `${link}/`});

  // * closed by the user (`onHelperCancel`)
  Object.assign(host, {willSendWebPage: null, noWebPage: true});
  await read(link);
  expect(host.noWebPage).toBe(true);
  expect(getWebPage).toHaveBeenCalledOnce();
});

test('a choice against the preview does not outlive the text it was about', () => {
  const {host} = setup();
  host.noWebPage = true;
  host.processWebPage('', []);
  host.clearHelper('reply', true);
  expect(host.noWebPage).toBeUndefined();
});

test.each([
  ['alone', false],
  ['under the preview of the text\'s link, which stays', true]
])('a draft\'s reply to a message that is no more goes with its plate, %s', async(_, hasPreview) => {
  const {host} = setup();
  const answered = deferredPromise<undefined>();
  host.managers.appMessagesManager = {
    getMessageByPeer: async(): Promise<undefined> => undefined,
    reloadMessage: () => answered
  };
  await host.initMessageReply({replyToMsgId: 10}, true);
  expect(host.getReplyTo()).toMatchObject({replyToMsgId: 10});
  if(hasPreview) host.willSendWebPage = {_: 'webPage', url: 'https://telegram.org'};
  const preview = host.willSendWebPage;
  host.saveDraftDebounced.mockClear();
  answered.resolve(undefined);
  await flush();

  expect(host.getReplyTo()).toBeUndefined();
  expect(host.helperType).toBeUndefined();
  expect(host.willSendWebPage).toBe(preview);
  expect(host.saveDraftDebounced).toHaveBeenCalledOnce();
});

test('a draft with the preview of its second link gets the first one\'s when the second is removed', async() => {
  const {host, getWebPage} = setup();
  const [first, second] = ['https://a.example', 'https://b.example'];
  const read = async(...links: string[]) => {
    let offset = 0;
    host.processWebPage(links.join(' '), links.map((link): MessageEntity => {
      const entity: MessageEntity = {_: 'messageEntityUrl', offset, length: link.length};
      offset += link.length + 1;
      return entity;
    }));
    await flush();
  };
  host.processingDraftMessage = draftMessage({
    message: `${first} ${second}`,
    media: {_: 'inputMediaWebPage', pFlags: {}, url: second}
  });
  await read(first, second);
  expect(host.willSendWebPage).toMatchObject({url: second});
  host.processingDraftMessage = undefined;

  await read(first);
  expect(getWebPage).toHaveBeenLastCalledWith(first);
  expect(host.willSendWebPage).toMatchObject({url: first});
});
