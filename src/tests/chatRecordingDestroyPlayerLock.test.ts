/*
 * While a voice message or a round video is recorded the media player is held (setSingleMedia: no other track
 * plays, the plate's queue and arrows stand still), and the recording's result hands it back. A round video's
 * result comes from its MediaRecorder's stop event: when the chat went in the middle of a recording (an account
 * switch), cancelling stopped the recorder and the release of its camera right after unhooked that event - the
 * player stayed held until something else took it.
 */
import '@/tests/mocks/chatInputIntegrationUi';
import {expect, test, vi} from 'vitest';
import ChatRecording from '@components/chat/recording/chatRecording';

function roundVideoInFlight() {
  const releaseMediaPlayback = vi.fn();
  const recording = Object.assign(Object.create(ChatRecording.prototype), {
    active: true,
    recordingType: 'video',
    releaseMediaPlayback,
    // * the cancel asks the recorder to stop; its result is the recorder's to hand over, later or never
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
