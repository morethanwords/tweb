// @vitest-environment ./src/tests/domEnv.ts
import {canEditMessageMediaWithEditor, createVideoSource} from '@components/chat/editMessageMedia';
import {MAX_EDITABLE_VIDEO_SIZE} from '@components/mediaEditor/support';
import withTimeout from '@helpers/schedulers/withTimeout';
import {Document, Message, Photo} from '@layer';
import {describe, expect, it, vi} from 'vitest';

const videoSize = vi.hoisted(() => ({width: 0}));
vi.mock('@helpers/onMediaLoad', () => ({default: () => Promise.resolve()}));
vi.mock('@helpers/dom/createVideo', () => ({default: () => {
  const video = document.createElement('video');
  Object.defineProperty(video, 'videoWidth', {value: videoSize.width});
  // * a video with no picture never has a frame to tell of
  video.requestVideoFrameCallback = (callback) => {
    if(videoSize.width) queueMicrotask(() => callback(0, {} as VideoFrameCallbackMetadata));
    return 1;
  };
  return video;
}}));

function photoMessage(sizes: Photo.photo['sizes'] = [{_: 'photoSize', type: 'y', w: 1280, h: 720, size: 100}]) {
  return {
    _: 'message',
    media: {
      _: 'messageMediaPhoto',
      photo: {_: 'photo', sizes} as Photo.photo
    }
  } as Message.message;
}

function documentMessage(document: Partial<Document.document>) {
  return {
    _: 'message',
    media: {
      _: 'messageMediaDocument',
      document: {_: 'document', size: 1024, ...document} as Document.document
    }
  } as Message.message;
}

describe('createVideoSource', () => {
  it.each([
    ['with a picture opens', 640, 'opened'],
    ['with no picture fails instead of never answering', 0, 'failed']
  ])('a video %s', async(_, width, expected) => {
    videoSize.width = width;
    const source = createVideoSource('blob:video');
    expect(await withTimeout(source.then(() => 'opened', () => 'failed'), 1000, 'still waiting')).toBe(expected);
  });
});

describe('canEditMessageMediaWithEditor', () => {
  it('accepts photos and playable videos', () => {
    expect(canEditMessageMediaWithEditor(photoMessage())).toBe(true);
    expect(canEditMessageMediaWithEditor(documentMessage({type: 'video'}))).toBe(true);
    expect(canEditMessageMediaWithEditor(documentMessage({type: 'gif'}))).toBe(true);
  });

  it('rejects media the editor cannot open', () => {
    expect(canEditMessageMediaWithEditor(undefined)).toBe(false);
    expect(canEditMessageMediaWithEditor({_: 'message'} as Message.message)).toBe(false);
    expect(canEditMessageMediaWithEditor(documentMessage({type: 'round'}))).toBe(false);
    expect(canEditMessageMediaWithEditor(documentMessage({type: 'voice'}))).toBe(false);
    expect(canEditMessageMediaWithEditor(documentMessage({type: 'sticker'}))).toBe(false);
    expect(canEditMessageMediaWithEditor(documentMessage({type: 'pdf'}))).toBe(false);
  });

  it('rejects a photo without a usable size and an oversized video', () => {
    expect(canEditMessageMediaWithEditor(photoMessage([{_: 'photoSizeEmpty', type: 'y'}]))).toBe(false);
    expect(canEditMessageMediaWithEditor(documentMessage({
      type: 'video',
      size: MAX_EDITABLE_VIDEO_SIZE + 1
    }))).toBe(false);
  });
});
