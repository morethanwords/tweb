import '@/tests/mocks/chatInputIntegrationUi';
import {expect, test, vi} from 'vitest';
import ChatRecording from '@components/chat/recording/chatRecording';

function roundVideoInFlight() {
  const releaseMediaPlayback = vi.fn();
  const recording = Object.assign(Object.create(ChatRecording.prototype), {
    active: true,
    recordingType: 'video',
    releaseMediaPlayback,
    onCancelRecordClick: vi.fn(),
    videoRecorder: {releaseStream: vi.fn()}
  }) as ChatRecording;
  return {recording, releaseMediaPlayback};
}

test('a chat that goes in the middle of a round video hands the player back', () => {
  const {recording, releaseMediaPlayback} = roundVideoInFlight();

  recording.destroy();

  expect(releaseMediaPlayback).toHaveBeenCalledOnce();
});
