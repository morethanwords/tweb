// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({pick: vi.fn(), send: vi.fn()}));

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/popups/pickUser', () => ({default: mocks.pick}));
vi.mock('@components/chat/input', () => ({default: {sendMessageWithForward: mocks.send}}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));

import showForwardPopup from '@components/popups/forward';
import rootScope from '@lib/rootScope';
import {setAppStateSilent} from '@stores/appState';

const DIRECT_MESSAGES = (200 as ChatId).toPeerId(true);
const FORUM = (100 as ChatId).toPeerId(true);
const PERSON = 42 as PeerId;

beforeEach(() => {
  vi.clearAllMocks();
  rootScope.managers = {
    apiManager: {getConfig: async() => ({message_length_max: 4096})},
    appMessagesManager: {getMessageByPeer: async() => ({_: 'message'})}
  } as any;
  setAppStateSilent('appConfig', {} as any);
  mocks.pick.mockReturnValue({getSelected: () => []});
});

test('messages forwarded to a person of a channel\'s direct messages name that person', async() => {
  mocks.send.mockResolvedValue({messageCount: 1});

  await showForwardPopup({[PERSON]: [1]});
  await mocks.pick.mock.calls[0][0].onSelect([
    {peerId: DIRECT_MESSAGES, monoforumThreadId: PERSON, key: `${DIRECT_MESSAGES}_${PERSON}`},
    {peerId: FORUM, threadId: 5, key: `${FORUM}_5`}
  ]);

  expect(mocks.send).toHaveBeenCalledOnce();
  expect(mocks.send.mock.calls[0][0].sendingParams).toMatchObject([
    {peerId: DIRECT_MESSAGES, threadId: undefined, replyToMonoforumPeerId: PERSON},
    {peerId: FORUM, threadId: 5, replyToMonoforumPeerId: undefined}
  ]);
});

test('a forward that was refused leaves the picker open, and does not count as done', async() => {
  mocks.send.mockResolvedValue(false);
  const onForwarded = vi.fn();

  await showForwardPopup({[PERSON]: [1]}, onForwarded);
  const {onSelect} = mocks.pick.mock.calls[0][0];
  const chosen = [{peerId: PERSON, key: `${PERSON}`}, {peerId: FORUM, key: `${FORUM}`}];
  await expect(onSelect(chosen)).rejects.toThrow();
  expect(onForwarded).not.toHaveBeenCalled();

  mocks.send.mockResolvedValue({messageCount: 1});
  await onSelect(chosen);
  expect(onForwarded).toHaveBeenCalledOnce();
});
