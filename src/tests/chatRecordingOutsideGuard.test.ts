import '@/tests/mocks/chatInputIntegrationUi';
import {describe, expect, test, vi} from 'vitest';
import ChatRecording from '@components/chat/recording/chatRecording';
import {getMiddleware} from '@helpers/middleware';

describe('the composer given another chat while a voice message is recorded', () => {
  function recordIn(peerId: number) {
    const chat = {type: 'chat', middlewareHelper: getMiddleware(), peerId, threadId: undefined as number};
    const recording = Object.assign(Object.create(ChatRecording.prototype), {
      active: true,
      destroyed: false,
      recordingType: 'voice',
      input: {chat}
    }) as any;
    const stop = recording.onCancelRecordClick = vi.fn();
    recording.recordingTarget = recording.keepChatContext();
    return {recording, chat, stop};
  }

  test('another chat: the recording is cancelled, nothing of it sent', () => {
    const {recording, chat, stop} = recordIn(1);
    chat.peerId = 2;
    recording.onChatTargetChange();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test('another topic of the same chat: cancelled too', () => {
    const {recording, chat, stop} = recordIn(1);
    chat.threadId = 5;
    recording.onChatTargetChange();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test('the same chat: the recording goes on', () => {
    const {recording, stop} = recordIn(1);
    recording.onChatTargetChange();
    expect(stop).not.toHaveBeenCalled();
  });
});
