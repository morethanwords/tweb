// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import '@/tests/mocks/chatInputIntegrationUi';
import RichMediaUploads from '@components/richMessageInput/media';
import editRichMediaItem from '@components/richMessageInput/editMedia';
import {createImageSource} from '@components/chat/editMessageMedia';
import type {ChatInputEditor} from '@components/chat/inputEditor/types';
import type {SendFileDetails, UploadedRichMessageMedia} from '@appManagers/appMessagesManager';
import ChatInput from '@components/chat/input';
import deferredPromise from '@helpers/cancellablePromise';
import idleController from '@helpers/idleController';
import {getMiddleware} from '@helpers/middleware';
import {toastNew} from '@components/toast';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/richMessageInput/mediaPreview', () => ({loadRichMediaPreview: async() => {}}));
const mediaEditor = vi.hoisted(() => ({open: vi.fn()}));
vi.mock('@components/mediaEditor', () => ({
  openMediaEditorFromMedia: mediaEditor.open,
  openMediaEditorFromMediaNoAnimation: mediaEditor.open
}));
// an audio's row is prepared before it goes in: jsdom never loads its metadata
const prepare = vi.hoisted(() => vi.fn<(file: File) => Promise<SendFileDetails>>(async(file) => ({file})));
vi.mock('@components/chat/inputEditor/prepareRichMediaUpload', () => ({default: prepare}));
vi.mock('@components/chat/editMessageMedia', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/chat/editMessageMedia')>(),
  createImageSource: vi.fn()
}));

function createSource() {
  const source = document.createElement('img');
  Object.defineProperties(source, {
    naturalWidth: {value: 100}, naturalHeight: {value: 100}
  });
  source.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
  document.body.append(source);
  return source;
}

afterEach(() => {
  prepare.mockReset().mockImplementation(async(file) => ({file}));
  vi.restoreAllMocks();
});

// an audio inserted through the composer's own services, its upload work stubbed
function mountAudioInsert({canSend, prepareRichMessageMedia = async() => ({document: {_: 'document', id: 'local'}})}: {
  canSend: () => Promise<boolean>,
  prepareRichMessageMedia?: () => Promise<{document: unknown}>
}) {
  const middleware = getMiddleware();
  const cancelRichMessageMedia = vi.fn();
  const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:media-context');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const editor = {
    captureSelection: () => ({revision: 0}),
    beginRichMediaUploads: vi.fn(() => true)
  };
  const host = Object.assign(Object.create(ChatInput.prototype), {
    richMessageInput: {editor, expanded: true, insertMedia: undefined as RichMediaUploads['insert'] | undefined},
    editMsgId: undefined,
    chat: {peerId: 42, threadId: 1, canSend, middlewareHelper: middleware},
    inputValueGeneration: 0,
    managers: {appMessagesManager: {prepareRichMessageMedia, cancelRichMessageMedia}}
  });
  const uploads = new RichMediaUploads({
    getEditor: () => editor as unknown as ChatInputEditor,
    isExpanded: () => true,
    services: host.createMediaServices()
  });
  vi.spyOn(uploads as any, 'run').mockResolvedValue(undefined);
  host.richMessageInput.insertMedia = uploads.insert.bind(uploads);
  const task = host.insertRichMediaFiles([
    new File(['test'], 'test.mp3', {type: 'audio/mpeg'})
  ], {type: 'text', from: 1, to: 1, revision: 0});
  return {cancelRichMessageMedia, createObjectURL, editor, host, middleware, task, uploads};
}

test.each(['none', 'peer', 'thread', 'edit', 'destroy'] as const)('rich media permission completion respects %s context', async(interruption) => {
  const permission = deferredPromise<boolean>();
  const {cancelRichMessageMedia, createObjectURL, editor, host, middleware, task, uploads} = mountAudioInsert({
    canSend: () => permission
  });
  if(interruption === 'peer') host.chat.peerId = 43;
  if(interruption === 'thread') host.chat.threadId = 2;
  if(interruption === 'edit') host.editMsgId = 99;
  if(interruption === 'destroy') middleware.destroy();
  permission.resolve(true);
  try {
    expect(await task).toBe(interruption === 'none');
    expect(editor.beginRichMediaUploads).toHaveBeenCalledTimes(interruption === 'none' ? 1 : 0);
    expect(createObjectURL).toHaveBeenCalledTimes(interruption === 'none' ? 1 : 0);
  } finally {
    uploads.destroy();
    middleware.destroy();
  }
  expect(cancelRichMessageMedia).toHaveBeenCalledTimes(interruption === 'none' ? 1 : 0);
});

test('an audio prepared for an insertion that no longer applies lets its upload go', async() => {
  const prepared = deferredPromise<{document: unknown}>();
  const prepareRichMessageMedia = vi.fn(() => prepared);
  const {cancelRichMessageMedia, editor, host, middleware, task, uploads} = mountAudioInsert({
    canSend: async() => true,
    prepareRichMessageMedia
  });
  await vi.waitFor(() => expect(prepareRichMessageMedia).toHaveBeenCalledOnce());
  host.chat.peerId = 43;
  prepared.resolve({document: {_: 'document', id: 'local'}});
  try {
    expect(await task).toBe(false);
    expect(editor.beginRichMediaUploads).not.toHaveBeenCalled();
    expect(cancelRichMessageMedia).toHaveBeenCalledOnce();
  } finally {
    uploads.destroy();
    middleware.destroy();
  }
});

test.each(['none', 'normal-close', 'typed', 'deleted', 'failed', 'peer', 'thread', 'edit', 'new-editor', 'destroy'] as const)(
  'edited media result respects %s after rendering completes', async(interruption) => {
    const middleware = getMiddleware();
    const pending = deferredPromise<{blob: Blob}>();
    mediaEditor.open.mockReset();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Blob(['photo'], {type: 'image/jpeg'})));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:editing-context');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.mocked(toastNew).mockClear();
    const source = createSource();
    let revision = 0;
    let place: ReturnType<ReturnType<ChatInputEditor['trackRichMediaItem']>> = {activeIndex: 0, from: 1, to: 2};
    const host = Object.assign(Object.create(ChatInput.prototype), {
      chat: {peerId: 42, threadId: 1, middlewareHelper: middleware},
      editMsgId: undefined,
      richMessageInput: {editor: {
        captureSelection: () => ({revision, from: 1, to: 2, type: 'node'}),
        trackRichMediaItem: () => () => place
      }},
      inputValueGeneration: 0,
      insertMedia: vi.fn(async() => true)
    });
    const editor = host.richMessageInput.editor;
    const contextIsCurrent = host.captureMessageInputContext();
    await editRichMediaItem({
      action: 'edit', grouped: false,
      media: {_: 'photo', pFlags: {}, id: '1', access_hash: '1', file_reference: new Uint8Array(), date: 0, dc_id: 2, sizes: []}, from: 1, to: 2, activeIndex: 0,
      sourceElement: source, previewUrl: 'blob:source'
    }, {
      editor: editor as unknown as ChatInputEditor,
      middleware: middleware.get(),
      isCurrent: () => contextIsCurrent() && host.richMessageInput.editor === editor,
      insert: host.insertMedia
    });
    expect(mediaEditor.open).toHaveBeenCalledOnce();
    const options = mediaEditor.open.mock.calls[0][0];
    const animatedPreview = options.dontCreatePreview ? undefined : document.body.appendChild(document.createElement('img'));
    const task = options.onEditFinish({getResult: () => pending, animatedPreview});
    if(interruption === 'normal-close') options.onClose();
    if(interruption === 'typed') {
      ++revision;
      place = {activeIndex: 0, from: 7, to: 8};
    }
    if(interruption === 'deleted') {
      ++revision;
      place = undefined;
    }
    if(interruption === 'peer') host.chat.peerId = 43;
    if(interruption === 'thread') host.chat.threadId = 2;
    if(interruption === 'edit') host.editMsgId = 99;
    if(interruption === 'new-editor') host.richMessageInput.editor = {};
    if(interruption === 'destroy') middleware.destroy();
    if(interruption === 'failed') {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      pending.reject(new Error('encoding failed'));
    } else {
      pending.resolve({blob: new Blob(['edited'], {type: 'image/jpeg'})});
    }
    try {
      await task;
      expect(host.insertMedia).toHaveBeenCalledTimes(
        ['none', 'normal-close', 'typed'].includes(interruption) ? 1 : 0
      );
      if(interruption === 'typed') {
        expect(host.insertMedia).toHaveBeenCalledWith(
          [expect.any(File)],
          {from: 7, to: 8, type: 'node'},
          {action: 'replace', activeIndex: 0, from: 7, to: 8}
        );
      }
      const toast = ({deleted: 'RichMessage.Error.InsertTargetChanged', failed: 'Error.AnError'} as Record<string, string>)[interruption];
      expect(vi.mocked(toastNew).mock.calls).toEqual(toast ? [[{langPackKey: toast}]] : []);
      expect(animatedPreview?.isConnected ?? false).toBe(false);
    } finally {
      animatedPreview?.remove();
      options.onClose();
      middleware.destroy();
      source.remove();
    }
  }
);

test.each(['typed', 'deleted', 'uploading'] as const)('media replacing an item while the message is %s', async(change) => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:replacement');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.mocked(toastNew).mockClear();
  const permission = deferredPromise<boolean>();
  let revision = 0;
  let place: ReturnType<ReturnType<ChatInputEditor['trackRichMediaItem']>> = {activeIndex: 0, from: 1, to: 2};
  const editor = {
    captureSelection: () => ({revision}),
    trackRichMediaItem: () => () => place,
    // * refused while another item of the album is being uploaded
    beginRichMediaUpload: vi.fn((_options: Parameters<ChatInputEditor['beginRichMediaUpload']>[0]) => change !== 'uploading')
  };
  const uploads = new RichMediaUploads({
    getEditor: () => editor as unknown as ChatInputEditor,
    isExpanded: () => true,
    services: {
      capture: () => ({
        authorize: () => permission,
        cancel: vi.fn(),
        isCurrent: () => true,
        prepare: vi.fn(),
        upload: vi.fn()
      })
    }
  });
  vi.spyOn(uploads as any, 'run').mockResolvedValue(undefined);
  const task = uploads.insert([
    new File(['edited'], 'edited.jpg', {type: 'image/jpeg'})
  ], {from: 1, to: 2, type: 'node', revision: 0}, {action: 'replace', activeIndex: 0, from: 1, to: 2});
  ++revision;
  place = change === 'deleted' ? undefined : {activeIndex: 1, from: 7, to: 8};
  permission.resolve(true);
  try {
    expect(await task).toBe(change === 'typed');
    if(change === 'typed') {
      expect(editor.beginRichMediaUpload).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        action: 'replace',
        activeIndex: 1,
        selection: {from: 7, to: 8, type: 'node'}
      }));
      expect(toastNew).not.toHaveBeenCalled();
    } else {
      expect(editor.beginRichMediaUpload).toHaveBeenCalledTimes(change === 'deleted' ? 0 : 1);
      expect(toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'RichMessage.Error.InsertTargetChanged'});
    }
  } finally {
    uploads.destroy();
  }
});

for(const stage of ['download', 'source'] as const) test.each([
  'none', 'peer', 'thread', 'edit', 'new-editor', 'new-value', 'document', 'destroy'
] as const)(`media editor opening after ${stage} respects %s context`, async(interruption) => {
  const middleware = getMiddleware();
  const download = deferredPromise<Response>();
  const loadingSource = deferredPromise<HTMLImageElement>();
  const source = createSource();
  const response = () => new Response(new Blob(['photo'], {type: 'image/jpeg'}));
  mediaEditor.open.mockClear();
  vi.mocked(createImageSource).mockReset().mockReturnValue(loadingSource);
  vi.spyOn(globalThis, 'fetch').mockReturnValue(stage === 'download' ? download : Promise.resolve(response()));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:opening-context');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  let revision = 0;
  const editor = {
    captureSelection: () => ({revision, from: 1, to: 2, type: 'node'}),
    trackRichMediaItem: () => () => ({activeIndex: 0, from: 1, to: 2})
  };
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {peerId: 42, threadId: 1, middlewareHelper: middleware},
    richMessageInput: {editor},
    editMsgId: undefined,
    inputValueGeneration: 0
  });
  const contextIsCurrent = host.captureMessageInputContext();
  const task = editRichMediaItem({
    action: 'edit', grouped: false,
    media: {_: 'photo', pFlags: {}, id: '1', access_hash: '1', file_reference: new Uint8Array(), date: 0, dc_id: 2, sizes: []},
    from: 1, to: 2, activeIndex: 0, previewUrl: 'blob:source',
    sourceElement: stage === 'download' ? source : undefined
  }, {
    editor: editor as unknown as ChatInputEditor,
    middleware: middleware.get(),
    isCurrent: () => contextIsCurrent() && host.richMessageInput.editor === editor,
    insert: vi.fn(async() => true)
  });
  if(stage === 'source') await vi.waitFor(() => expect(createImageSource).toHaveBeenCalledOnce());
  if(interruption === 'peer') host.chat.peerId = 43;
  if(interruption === 'thread') host.chat.threadId = 2;
  if(interruption === 'edit') host.editMsgId = 99;
  if(interruption === 'new-editor') host.richMessageInput.editor = {};
  if(interruption === 'new-value') ++host.inputValueGeneration;
  if(interruption === 'document') ++revision;
  if(interruption === 'destroy') middleware.destroy();
  download.resolve(response());
  loadingSource.resolve(source);
  await task;
  try {
    expect(mediaEditor.open).toHaveBeenCalledTimes(interruption === 'none' ? 1 : 0);
    if(stage === 'source' && interruption !== 'none') expect(revoke).toHaveBeenCalledWith('blob:opening-context');
  } finally {
    mediaEditor.open.mock.calls[0]?.[0].onClose();
    middleware.destroy();
    source.remove();
  }
});

function mountAttachmentPicker({expanded, permission}: {expanded: boolean, permission: Promise<boolean>}) {
  const middleware = getMiddleware();
  const input = document.createElement('input');
  input.type = 'file';
  const click = vi.spyOn(input, 'click').mockImplementation(() => {});
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {peerId: 42, threadId: 1},
    editMsgId: undefined,
    inputValueGeneration: 0,
    richMessageInput: {
      expanded,
      editor: {captureSelection: () => ({revision: 0, from: 1, to: 1, type: 'text'})},
      insertMedia: vi.fn(async() => true)
    },
    getMiddleware: () => middleware.get(),
    getEphemeralSendingSnapshot: (): undefined => undefined,
    showSlowModeTooltipIfNeeded: () => permission,
    btnSendContainer: {parentElement: document.body},
    fileInput: input
  });
  const files = [new File(['photo'], 'photo.jpg', {type: 'image/jpeg'})];
  return {click, files, host, middleware};
}

for(const stage of ['permission', 'picker'] as const) test.each([
  'none', 'peer', 'thread', 'edit', 'new-editor', 'new-value', 'destroy'
] as const)(`${stage} file selection respects %s context`, async(interruption) => {
  const permission = deferredPromise<boolean>();
  const {click, files, host, middleware} = mountAttachmentPicker({expanded: stage === 'picker', permission});
  const task = host.openAttachmentPicker(false, true, false);
  if(stage === 'picker') await task;
  if(interruption === 'peer') host.chat.peerId = 43;
  if(interruption === 'thread') host.chat.threadId = 2;
  if(interruption === 'edit') host.editMsgId = 99;
  if(interruption === 'new-editor') host.richMessageInput.editor = {};
  if(interruption === 'new-value') ++host.inputValueGeneration;
  if(interruption === 'destroy') middleware.destroy();
  if(stage === 'permission') {
    permission.resolve(false);
    await task;
    expect(click).toHaveBeenCalledTimes(interruption === 'none' ? 1 : 0);
    host.fileSelectionPromise?.resolve([]);
  } else {
    host.handleSelectedFiles(files);
    expect(await host.fileSelectionPromise).toEqual(interruption === 'none' ? files : []);
    expect(host.richMessageInput.insertMedia).toHaveBeenCalledTimes(interruption === 'none' ? 1 : 0);
    expect(host.fileSelectionIsCurrent).toBeUndefined();
  }
  middleware.destroy();
});

test.each(['change', 'cancel'] as const)('the window refocused while the picker is open, then %s', async(outcome) => {
  vi.useFakeTimers();
  const wasIdle = idleController.isIdle;
  const {files, host, middleware} = mountAttachmentPicker({expanded: true, permission: Promise.resolve(false)});
  const settled = vi.fn();
  host.onFileSelection = (promise: Promise<File[]>) => promise.then(settled);
  try {
    await host.openAttachmentPicker(false, true, false);
    idleController.isIdle = true;
    idleController.isIdle = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(settled).toHaveBeenCalledWith([]);

    host.handleSelectedFiles(outcome === 'change' ? files : []);
    expect(host.richMessageInput.insertMedia.mock.calls.map(([inserted]: [File[]]) => inserted))
    .toEqual(outcome === 'change' ? [files] : []);
    expect(host.fileSelectionIsCurrent).toBeUndefined();
  } finally {
    idleController.isIdle = wasIdle;
    middleware.destroy();
    vi.useRealTimers();
  }
});

test('a jump within the chat keeps the uploads of the field going', () => {
  const chat = getMiddleware();
  const bubbles = getMiddleware();
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {peerId: 42, threadId: 1, middlewareHelper: chat},
    editMsgId: undefined,
    getMiddleware: () => bubbles.get(),
    inputValueGeneration: 0
  });
  const session = host.createMediaServices().capture();
  try {
    bubbles.clean();
    expect(session.isCurrent()).toBe(true);
    chat.clean();
    expect(session.isCurrent()).toBe(false);
  } finally {
    bubbles.destroy();
    chat.destroy();
  }
});

describe('rich-message media retry and cancel history', () => {
  const details = (file: File): SendFileDetails => ({file, duration: 0, height: 1, width: 1});
  const image = (name: string) => new File([name], name, {type: 'image/jpeg'});

  function setupRetry() {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:rich-media-retry');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const uploadIds: string[] = [];
    const document = {pending: [] as string[], history: [] as string[]};
    const editor = {
      captureSelection: () => ({revision: 0}),
      beginRichMediaUploads: vi.fn((options: {id: string}[]) => {
        options.forEach(({id}) => uploadIds.push(id));
        document.pending.push(...options.map(({id}) => id));
        return true;
      }),
      cancelRichMediaUpload: vi.fn((id: string) => {
        document.pending = document.pending.filter((pending) => pending !== id);
        document.history.push(id);
        return true;
      }),
      completeRichMediaUpload: vi.fn(() => true),
      getPendingRichMediaUploadIds: () => document.pending,
      getReferencedRichMediaUploadIds: () => [...document.pending, ...document.history],
      removeRichMediaUpload: vi.fn(() => true),
      updateRichMediaUpload: vi.fn(() => true)
    };

    const upload = vi.fn(async(): Promise<UploadedRichMessageMedia> => {throw new Error('upload rejected');});
    const cancel = vi.fn();
    const uploads = new RichMediaUploads({
      getEditor: () => editor as unknown as ChatInputEditor,
      isExpanded: () => true,
      services: {
        capture: () => ({
          authorize: async() => true,
          cancel,
          isCurrent: () => true,
          prepare: vi.fn(),
          upload
        })
      }
    });

    const insert = (files: File[]) => uploads.insert(files, {
      type: 'text', from: 1, to: 1, revision: 0
    } as unknown as Parameters<RichMediaUploads['insert']>[1]);

    const preparedNames = () => prepare.mock.calls.map(([file]) => file.name);

    return {cancel, document, editor, insert, preparedNames, upload, uploadIds, uploads};
  }

  test('a retry leaves an item that is still preparing to its own run', async() => {
    const {insert, preparedNames, upload, uploadIds, uploads} = setupRetry();
    const slow = deferredPromise<SendFileDetails>();
    prepare.mockImplementation(async(file) => file.name === 'slow.jpg' ? slow : details(file));

    expect(await insert([image('fast.jpg'), image('slow.jpg')])).toBe(true);
    await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    expect(preparedNames()).toEqual(['fast.jpg', 'slow.jpg']);

    uploads.handleAction('retry', uploadIds[0]);
    await Promise.resolve();

    expect(preparedNames().filter((name) => name === 'slow.jpg')).toHaveLength(1);
    expect(preparedNames().filter((name) => name === 'fast.jpg')).toHaveLength(2);

    slow.resolve(details(image('slow.jpg')));
    await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(3));
    expect(preparedNames().filter((name) => name === 'slow.jpg')).toHaveLength(1);

    uploads.destroy();
  });

  test('a cancelled upload waits in history and starts over when Undo brings it back', async() => {
    const {cancel, document, editor, insert, upload, uploadIds, uploads} = setupRetry();
    const photo = (id: string) => ({type: 'photo', photo: {_: 'photo', id}}) as UploadedRichMessageMedia;
    const cancelled = deferredPromise<UploadedRichMessageMedia>();
    prepare.mockImplementation(async(file) => details(file));
    upload.mockReturnValueOnce(cancelled).mockResolvedValueOnce(photo('2'));

    expect(await insert([image('photo.jpg')])).toBe(true);
    await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce());
    const [uploadId] = uploadIds;

    uploads.handleAction('remove', uploadId);
    expect(cancel).toHaveBeenCalledOnce();
    expect(editor.cancelRichMediaUpload).toHaveBeenCalledWith(uploadId);
    expect(editor.removeRichMediaUpload).not.toHaveBeenCalled();
    uploads.reconcile();
    expect(uploads.pendingTasks).toBe(1);

    cancelled.resolve(photo('1'));
    await Promise.resolve();
    await Promise.resolve();

    document.pending.push(uploadId);
    document.history = [];
    uploads.reconcile();
    await vi.waitFor(() => expect(editor.completeRichMediaUpload).toHaveBeenCalledOnce());
    expect(editor.completeRichMediaUpload).toHaveBeenCalledWith(uploadId, [photo('2')]);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(uploads.pendingTasks).toBe(0);
  });

  test('a cancelled upload is released once history no longer holds it', async() => {
    const {cancel, document, insert, upload, uploadIds, uploads} = setupRetry();
    prepare.mockImplementation(async(file) => details(file));
    upload.mockReturnValueOnce(new Promise(() => {}));

    expect(await insert([image('photo.jpg')])).toBe(true);
    await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce());
    uploads.handleAction('remove', uploadIds[0]);
    uploads.reconcile();
    expect(uploads.pendingTasks).toBe(1);

    document.history = [];
    uploads.reconcile();
    expect(uploads.pendingTasks).toBe(0);
    expect(cancel).toHaveBeenCalledOnce();
  });
});
