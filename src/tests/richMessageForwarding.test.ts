import {describe, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import type {InputPeer, Message, Updates} from '@layer';
import {makeWidgetMedia} from '@/tests/helpers/widgetFixtures';

const sourcePeerId = (42 as UserId).toPeerId(false);
const targetPeerId = (43 as UserId).toPeerId(false);
const selfPeerId = (1 as UserId).toPeerId(false);
const mid = 7;

const inputPeer: InputPeer.inputPeerUser = {
  _: 'inputPeerUser',
  user_id: 42,
  access_hash: '1'
};

function makeUpdates(): Updates.updates {
  return {
    _: 'updates',
    updates: [],
    users: [],
    chats: [],
    date: 0,
    seq: 0
  };
}

function makeSourceMessage(rich: boolean, widget?: boolean): Message.message {
  return {
    _: 'message',
    id: mid,
    mid,
    peerId: sourcePeerId,
    fromId: sourcePeerId,
    pFlags: {},
    date: 1,
    message: 'forward me',
    media: widget ? makeWidgetMedia({pFlags: {can_query: true, background_query: true}, chat_data: 'its chat\'s', public_data: 'shared'}) : undefined,
    rich_message: rich ? {
      _: 'richMessage',
      pFlags: {},
      blocks: [{
        _: 'pageBlockParagraph',
        text: {_: 'textPlain', text: 'forward me'}
      }],
      photos: [],
      documents: []
    } : undefined
  } as Message.message;
}

function makeManager(options: {premium: boolean, rich: boolean, widget?: boolean}) {
  const manager = new AppMessagesManager();
  const sourceMessage = makeSourceMessage(options.rich, options.widget);
  const outgoingMessages: Message.message[] = [];
  const invokeApiAfter = vi.fn().mockResolvedValue(makeUpdates());
  const generateForwardHeader = vi.fn().mockReturnValue({
    _: 'messageFwdHeader',
    pFlags: {},
    date: sourceMessage.date
  });

  Object.assign(manager as any, {
    apiManager: {
      getConfig: vi.fn().mockResolvedValue({forwarded_count_max: 100}),
      invokeApiAfter
    },
    apiUpdatesManager: {
      processPaidMessageUpdate: vi.fn(),
      processUpdateMessage: vi.fn()
    },
    appMessagesIdsManager: {
      splitMessageIdsByChannels: vi.fn((mids: number[]) => [[undefined, {mids, messageIds: mids}]]),
      generateMessageId: vi.fn((id: number) => id)
    },
    appPeersManager: {
      peerId: selfPeerId,
      getInputPeerById: vi.fn(() => inputPeer),
      getPeerMigratedTo: vi.fn(),
      isBotforum: vi.fn().mockReturnValue(false),
      isChannel: vi.fn().mockReturnValue(false)
    },
    pendingByRandomId: {},
    repayRequestHandler: {tryRegisterRequest: vi.fn()},
    rootScope: {premium: options.premium},
    log: vi.fn()
  });

  vi.spyOn(manager, 'checkSendOptions').mockResolvedValue({
    appConfig: {rich_message_posting: 'enabled'}
  } as any);
  vi.spyOn(manager, 'getMessageByPeer').mockReturnValue(sourceMessage);
  vi.spyOn(manager, 'generateOutgoingMessage').mockImplementation((peerId) => {
    const message = {
      _: 'message',
      id: -mid,
      mid: -mid,
      peerId,
      pFlags: {},
      date: 1,
      message: '',
      random_id: '1'
    } as Message.message;
    outgoingMessages.push(message);
    return message;
  });
  vi.spyOn(manager, 'beforeMessageSending').mockImplementation(() => undefined);
  vi.spyOn(manager, 'getInputReplyTo').mockReturnValue(undefined);
  vi.spyOn(manager as any, 'generateForwardHeader').mockImplementation(generateForwardHeader);
  vi.spyOn(manager as any, 'onMessagesSendError').mockImplementation(() => undefined);
  const forwardMessagesInner = vi.spyOn(manager, 'forwardMessagesInner');

  return {
    forwardMessagesInner,
    generateForwardHeader,
    invokeApiAfter,
    manager,
    outgoingMessages
  };
}

async function forwardWithoutAuthor(manager: AppMessagesManager, dropCaptions = false) {
  await manager.forwardMessages({
    peerId: targetPeerId,
    fromPeerId: sourcePeerId,
    mids: [mid],
    dropAuthor: true,
    dropCaptions
  });
}

describe('rich-message forward author privacy', () => {
  test('keeps the rich author for non-Premium even when rich posting is enabled', async() => {
    const {
      forwardMessagesInner,
      generateForwardHeader,
      invokeApiAfter,
      manager,
      outgoingMessages
    } = makeManager({premium: false, rich: true});

    await forwardWithoutAuthor(manager);

    expect(forwardMessagesInner).toHaveBeenCalledWith(expect.objectContaining({
      allowDropRichAuthor: false,
      dropAuthor: true
    }));
    expect(generateForwardHeader).toHaveBeenCalledTimes(1);
    expect(outgoingMessages[0].fwd_from).toBeDefined();
    expect(invokeApiAfter).toHaveBeenCalledWith(
      'messages.forwardMessages',
      expect.objectContaining({
        drop_author: undefined,
        drop_media_captions: undefined
      }),
      expect.any(Object)
    );
  });

  test('allows Premium to hide the rich author', async() => {
    const {
      forwardMessagesInner,
      generateForwardHeader,
      manager,
      outgoingMessages
    } = makeManager({premium: true, rich: true});

    await forwardWithoutAuthor(manager);

    expect(forwardMessagesInner).toHaveBeenCalledWith(expect.objectContaining({
      allowDropRichAuthor: true,
      dropAuthor: true
    }));
    expect(generateForwardHeader).not.toHaveBeenCalled();
    expect(outgoingMessages[0].fwd_from).toBeUndefined();
  });

  test('preserves captions together with the author for protected rich forwards', async() => {
    const {invokeApiAfter, manager} = makeManager({premium: false, rich: true});

    await forwardWithoutAuthor(manager, true);

    expect(invokeApiAfter).toHaveBeenCalledWith(
      'messages.forwardMessages',
      expect.objectContaining({
        drop_author: undefined,
        drop_media_captions: undefined
      }),
      expect.any(Object)
    );
  });

  test('keeps a widget\'s author and caption even for Premium', async() => {
    const {
      generateForwardHeader,
      invokeApiAfter,
      manager,
      outgoingMessages
    } = makeManager({premium: true, rich: false, widget: true});

    await forwardWithoutAuthor(manager, true);

    expect(generateForwardHeader).toHaveBeenCalledTimes(1);
    expect(outgoingMessages[0].fwd_from).toBeDefined();
    expect(invokeApiAfter).toHaveBeenCalledWith(
      'messages.forwardMessages',
      expect.objectContaining({
        drop_author: undefined,
        drop_media_captions: undefined
      }),
      expect.any(Object)
    );
    expect(outgoingMessages[0].media).toMatchObject({pFlags: {is_copy: true}, public_data: 'shared'});
    expect((outgoingMessages[0].media as any).pFlags).toEqual({is_copy: true});
    expect(outgoingMessages[0].media).not.toHaveProperty('chat_data');
  });

  test('still hides the author of an ordinary forward for non-Premium', async() => {
    const {
      forwardMessagesInner,
      generateForwardHeader,
      manager,
      outgoingMessages
    } = makeManager({premium: false, rich: false});

    await forwardWithoutAuthor(manager);

    expect(forwardMessagesInner).toHaveBeenCalledWith(expect.objectContaining({
      allowDropRichAuthor: false,
      dropAuthor: true
    }));
    expect(generateForwardHeader).not.toHaveBeenCalled();
    expect(outgoingMessages[0].fwd_from).toBeUndefined();
  });
});

describe('forward at a time', () => {
  test('starts the forwarded video at the second asked for ("Share at 0:42")', async() => {
    const {invokeApiAfter, manager} = makeManager({premium: false, rich: false});

    await manager.forwardMessages({peerId: targetPeerId, fromPeerId: sourcePeerId, mids: [mid], videoTimestamp: 42});

    expect(invokeApiAfter).toHaveBeenCalledWith(
      'messages.forwardMessages',
      expect.objectContaining({video_timestamp: 42}),
      expect.any(Object)
    );
  });

  test('leaves the time out of a plain forward', async() => {
    const {invokeApiAfter, manager} = makeManager({premium: false, rich: false});

    await manager.forwardMessages({peerId: targetPeerId, fromPeerId: sourcePeerId, mids: [mid]});

    expect(invokeApiAfter.mock.calls[0][1].video_timestamp).toBeUndefined();
  });
});

test('a forwarded reply to a message forwarded along with it stays in the topic it is sent to', async() => {
  const {manager, outgoingMessages} = makeManager({premium: false, rich: false});
  const source = makeSourceMessage(false);
  const messages = new Map<number, Message.message>([
    [7, source],
    [8, {...source, id: 8, mid: 8, reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 7}}]
  ]);
  let tempId = 0;
  vi.mocked(manager.getMessageByPeer).mockImplementation((_, mid) => messages.get(mid!));
  vi.mocked(manager.generateOutgoingMessage).mockImplementation(() => {
    const id = --tempId;
    const message = {
      _: 'message', id, mid: id, pFlags: {}, date: 1, message: '', random_id: '' + id,
      reply_to: {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: 77}
    } as any;
    outgoingMessages.push(message);
    return message;
  });

  await manager.forwardMessages({peerId: targetPeerId, threadId: 77, fromPeerId: sourcePeerId, mids: [7, 8]});

  expect(outgoingMessages[1].reply_to).toMatchObject({reply_to_msg_id: -1, reply_to_top_id: 77, pFlags: {forum_topic: true}});
});
