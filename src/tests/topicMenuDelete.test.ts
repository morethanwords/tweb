// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatTopbar from '@components/chat/topbar';
import {ChatType} from '@components/chat/chatType';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const GROUP = (100 as ChatId).toPeerId(true);

describe('the delete of an open chat\'s menu', () => {
  function canDelete({threadId, right = false}: {threadId?: number, right?: boolean}): Promise<boolean> {
    const topic = {_: 'forumTopic', id: threadId};
    const topbar = new ChatTopbar({peerId: GROUP, type: ChatType.Chat, threadId} as any, {} as any, {
      appMessagesManager: {getDialogOnly: async() => ({})},
      dialogsStorage: {
        getForumTopic: async() => topic,
        getTopicRights: async(asked: any) => ({canDelete: asked === topic && right})
      }
    } as any) as any;
    return topbar.verifyIfCanDeleteChat();
  }

  test('is the topic\'s when one is open, for who may delete it', async() => {
    expect(await canDelete({threadId: 5, right: true})).toBe(true);
    expect(await canDelete({threadId: 5})).toBe(false);
  });

  test('leaves a group for anyone in it', async() => {
    expect(await canDelete({})).toBe(true);
  });
});
