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

test('messages forwarded to a person of a channel\'s direct messages name that person', async() => {
  rootScope.managers = {
    apiManager: {getConfig: async() => ({message_length_max: 4096})},
    appMessagesManager: {getMessageByPeer: async() => ({_: 'message'})}
  } as any;
  setAppStateSilent('appConfig', {} as any);
  mocks.pick.mockReturnValue({getSelected: () => [], deselect: vi.fn()});
  mocks.send.mockResolvedValue({messageCount: 1});

  await showForwardPopup({[PERSON]: [1]});
  await mocks.pick.mock.calls[0][0].onSelect([
    {peerId: DIRECT_MESSAGES, monoforumThreadId: PERSON, key: `${DIRECT_MESSAGES}_${PERSON}`},
    {peerId: FORUM, threadId: 5, key: `${FORUM}_5`}
  ]);

  expect(mocks.send.mock.calls.map(([{sendingParams}]) => sendingParams)).toMatchObject([
    {peerId: DIRECT_MESSAGES, threadId: undefined, replyToMonoforumPeerId: PERSON},
    {peerId: FORUM, threadId: 5, replyToMonoforumPeerId: undefined}
  ]);
});
