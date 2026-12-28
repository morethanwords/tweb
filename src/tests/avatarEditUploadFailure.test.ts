// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import deferredPromise, {bindPromiseToDeferred} from '@helpers/cancellablePromise';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';
import rootScope from '@lib/rootScope';
import type {Mock} from 'vitest';

const mocks = vi.hoisted(() => ({
  onFinish: undefined as ((arg: any) => any) | undefined,
  upload: vi.fn(),
  toastError: vi.fn()
}));

vi.mock('@helpers/getFileAndOpenEditor', () => ({
  getFileAndOpenEditor: (opts: any) => {
    mocks.onFinish = opts.onFinish;
  }
}));
vi.mock('@lib/appDownloadManager', () => ({default: {upload: mocks.upload}}));
vi.mock('@components/icon', () => ({default: (): HTMLElement => document.createElement('span')}));
vi.mock('@components/button', () => ({default: (): HTMLElement => document.createElement('button')}));
vi.mock('@components/mediaEditor/renderProgressCircle', () => ({default: (): null => null}));
vi.mock('@components/mediaEditor/utils', () => ({snapToViewport: (_ratio: number, width: number, height: number) => [width, height]}));
vi.mock('@components/mediaEditor/finalRender/createFinalResult', () => ({}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@helpers/animateImageToTarget', () => ({animateImageToTarget: () => ({promise: Promise.resolve()})}));
vi.mock('@helpers/createImageAndURLFromBlob', () => ({
  createImageAndURLFromBlob: async() => ({ok: true, url: '', img: document.createElement('img')})
}));

import AvatarEdit, {pickAvatarAndUpload, type AvatarEditPayload} from '@components/avatarEdit';
import {registerAccountBinder} from '@lib/accounts/bindManagersToAccount';
import noop from '@helpers/noop';

beforeEach(() => {
  mocks.toastError.mockClear();
  mocks.upload.mockReset().mockImplementation((_blob: Blob, _name: string, promise: Promise<any>) => {
    const upload = deferredPromise<any>();
    bindPromiseToDeferred(promise, upload);
    return upload;
  });
});

describe('pickAvatarAndUpload', () => {
  it('lets the caller know when the server refuses the uploaded photo', async() => {
    const managers: any = {
      apiFileManager: {upload: () => Promise.resolve({_: 'inputFile'})},
      appProfileManager: {uploadProfilePhoto: vi.fn(() => Promise.reject(new Error('PHOTO_INVALID')))}
    };
    const onUploaded = vi.fn();
    const onUploadFailed = vi.fn();
    pickAvatarAndUpload({managers, mode: 'fallback', onUploaded, onUploadFailed} as any);

    const result: any = {
      getResult: async() => ({blob: new Blob(['x'])}),
      isVideo: false
    };
    await expect(mocks.onFinish!({editorResult: result})).resolves.toBeUndefined();

    expect(managers.appProfileManager.uploadProfilePhoto).toHaveBeenCalled();
    expect(onUploaded).not.toHaveBeenCalled();
    expect(onUploadFailed).toHaveBeenCalledTimes(1);
  });

  it('tells the person of the refusal when the caller has nothing of its own to say', async() => {
    const refusal = {type: 'PHOTO_CROP_SIZE_SMALL'};
    const managers: any = {
      apiFileManager: {upload: () => Promise.resolve({_: 'inputFile'})},
      appProfileManager: {uploadContactProfilePhoto: () => Promise.reject(refusal)}
    };
    const onUploaded = vi.fn();
    pickAvatarAndUpload({managers, mode: {userId: 1}, onUploaded} as any);

    await mocks.onFinish!({editorResult: {getResult: async() => ({blob: new Blob(['x'])}), isVideo: false}}).catch(noop);

    expect(onUploaded).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(refusal, expect.any(String), managers);
  });

  it.each([
    ['UPLOAD_FAILED', 1],
    ['UPLOAD_CANCELED', 0]
  ])('an upload that ends in %s is told of %i times', async(type, times) => {
    const uploadContactProfilePhoto = vi.fn();
    const managers: any = {
      apiFileManager: {upload: () => Promise.reject({type})},
      appProfileManager: {uploadContactProfilePhoto}
    };
    pickAvatarAndUpload({managers, mode: {userId: 1}} as any);

    await mocks.onFinish!({editorResult: {getResult: async() => ({blob: new Blob(['x'])}), isVideo: false}});

    expect(uploadContactProfilePhoto).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledTimes(times);
  });

  it('sets the photo in its own account after a switch to another one, and says nothing there', async() => {
    const session = {accountNumber: 1 as const, ended: false};
    const account = {
      apiFileManager: {upload: vi.fn(async() => ({_: 'inputFile'}))},
      appProfileManager: {uploadContactProfilePhoto: vi.fn(async() => {})}
    };
    const dropped = () => Promise.reject({type: 'MIDDLEWARE'});
    const managers: any = {
      apiFileManager: {upload: () => Promise.resolve()},
      appProfileManager: {uploadContactProfilePhoto: dropped}
    };
    registerAccountBinder(managers, {bind: () => account, session: () => managers, of: session});
    const onUploaded = vi.fn();
    pickAvatarAndUpload({managers, mode: {userId: 1}, onUploaded} as any);

    const getResult = async() => {
      session.ended = true;
      return {blob: new Blob(['x'])};
    };
    await mocks.onFinish!({editorResult: {getResult, isVideo: false}}).catch(noop);

    expect(account.apiFileManager.upload).toHaveBeenCalledOnce();
    expect(account.appProfileManager.uploadContactProfilePhoto).toHaveBeenCalledWith(expect.objectContaining({userId: 1}));
    expect(onUploaded).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  describe('a photo chosen while the one before it is on its way', () => {
    const setUp = () => {
      const uploads: Array<{name: string, promise: ReturnType<typeof deferredPromise<any>>, cancel: Mock<() => void>}> = [];
      mocks.upload.mockImplementation((_blob: Blob, name: string) => {
        const promise = deferredPromise<any>();
        const cancel = vi.fn(() => promise.reject({type: 'UPLOAD_CANCELED'}));
        promise.cancel = cancel;
        uploads.push({name, promise, cancel});
        return promise;
      });
      const uploadContactProfilePhoto = vi.fn(async(_options: any) => {});
      const managers: any = {
        apiFileManager: {upload: async() => ({_: 'inputFile'})},
        appProfileManager: {uploadContactProfilePhoto}
      };
      const pick = (mode: any, getResult: () => any = () => ({blob: new Blob(['x'])}), cancel?: () => void) => {
        const onUploaded = vi.fn();
        pickAvatarAndUpload({managers, mode, onUploaded});
        return {onUploaded, done: mocks.onFinish!({editorResult: {getResult, cancel, isVideo: false}}) as Promise<void>};
      };
      return {uploads, uploadContactProfilePhoto, pick};
    };
    const userId = 7 as UserId;

    it('takes its place, under a name of its own', async() => {
      const {uploads, uploadContactProfilePhoto, pick} = setUp();
      const first = pick({userId});
      await pause(0);
      const second = pick({userId});
      await pause(0);
      expect(uploads[0].cancel).toHaveBeenCalledOnce();
      expect(uploads[1].name).not.toBe(uploads[0].name);

      const file = {_: 'inputFile', name: 'second'};
      uploads[1].promise.resolve(file);
      await second.done;
      expect(uploadContactProfilePhoto).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({userId, file, save: true}));
      expect(first.onUploaded).not.toHaveBeenCalled();
      expect(second.onUploaded).toHaveBeenCalledOnce();
    });

    it('stops the rendering of the one before it', async() => {
      const {uploads, uploadContactProfilePhoto, pick} = setUp();
      const render = deferred<any>();
      const cancel = vi.fn(() => render.reject(new Error('canceled')));
      const first = pick({userId}, () => render.promise, cancel);
      const second = pick({userId});
      expect(cancel).toHaveBeenCalledOnce();
      await expect(first.done).resolves.toBeUndefined();

      expect(uploads).toHaveLength(1);
      uploads[0].promise.resolve({_: 'inputFile', name: 'second'});
      await second.done;
      expect(uploadContactProfilePhoto).toHaveBeenCalledOnce();
    });

    it('tells that one could not be rendered, and lets the next one through', async() => {
      const {uploads, pick} = setUp();
      const cancel = vi.fn();
      await expect(pick({userId}, () => Promise.reject(new Error('no codec')), cancel).done).resolves.toBeUndefined();
      expect(mocks.toastError).toHaveBeenCalledOnce();
      const second = pick({userId});
      await pause(0);
      expect(cancel).not.toHaveBeenCalled();
      uploads[0].promise.resolve({_: 'inputFile'});
      await second.done;
    });

    it('leaves alone what is set elsewhere', async() => {
      const {uploads, uploadContactProfilePhoto, pick} = setUp();
      const picked = [pick({userId}), pick({userId, suggest: true}), pick({userId: 8 as UserId})];
      await pause(0);
      uploads.forEach(({promise}) => promise.resolve({_: 'inputFile'}));
      await Promise.all(picked.map(({done}) => done));
      expect(uploadContactProfilePhoto).toHaveBeenCalledTimes(3);
    });
  });
});

describe('AvatarEdit: a video that is still being rendered', () => {
  const cover = new Blob(['cover']), clip = new Blob(['clip']);

  beforeEach(() => {
    rootScope.managers = {apiFileManager: {upload: async() => ({_: 'inputFile'})}} as any;
  });

  function setup() {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const onChange = vi.fn<(payload: AvatarEditPayload | undefined) => void>();
    const avatarEdit = new AvatarEdit(onChange);
    simulateClickEvent(avatarEdit.container);

    const render = deferred<any>();
    const makePreview = () => {
      const preview = document.createElement('img');
      preview.animate = (() => ({finished: Promise.resolve()})) as any;
      document.body.append(preview);
      return preview;
    };
    const videoPreview = makePreview();
    const pickVideo = async() => {
      mocks.onFinish!({editorResult: {
        isVideo: true,
        width: 1,
        height: 1,
        videoDuration: 10,
        editingMediaState: {videoCropStart: 0.1, videoCropLength: 0.5, videoThumbnailPosition: 0.3},
        animatedPreview: videoPreview,
        getResult: () => render.promise
      }});
      await pause(0);
    };
    const pickPhoto = async() => {
      mocks.onFinish!({editorResult: {
        isVideo: false,
        width: 1,
        height: 1,
        animatedPreview: makePreview(),
        getResult: () => ({blob: new Blob(['photo'])})
      }});
      await pause(0);
    };
    const chosen = () => onChange.mock.lastCall?.[0];

    return {avatarEdit, onChange, render, videoPreview, pickVideo, pickPhoto, chosen};
  }

  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('is already the chosen avatar, and is uploaded once it is ready', async() => {
    const {onChange, render, pickVideo, chosen} = setup();
    await pickVideo();
    expect(onChange).toHaveBeenCalledTimes(1);

    const payload = chosen()!;
    expect(payload.videoStartTs).toBeCloseTo(2);
    const uploads = Promise.all([payload.file(), payload.video!()]);
    await pause(0);
    expect(mocks.upload).not.toHaveBeenCalled();

    render.resolve({blob: clip, thumb: {blob: cover}});
    await uploads;
    expect(mocks.upload.mock.calls.map(([blob]) => blob === cover ? 'cover' : blob === clip ? 'clip' : blob)).toEqual(['cover', 'clip']);
  });

  it('is uploaded by the account it was chosen in, not by the tab that may leave it', async() => {
    const makeManagers = () => ({apiFileManager: {upload: vi.fn().mockResolvedValue({_: 'inputFile'})}});
    const account = makeManagers(), tab = makeManagers(), switchedTo = makeManagers();
    registerAccountBinder(tab, {bind: () => account, session: () => tab});
    rootScope.managers = tab as any;
    const {render, pickVideo, chosen} = setup();
    await pickVideo();
    const video = chosen()!.video!();

    rootScope.managers = switchedTo as any;
    render.resolve({blob: clip, thumb: {blob: cover}});
    await video;
    expect(account.apiFileManager.upload).toHaveBeenCalledWith({file: clip, fileName: expect.any(String)});
    expect(tab.apiFileManager.upload).not.toHaveBeenCalled();
    expect(switchedTo.apiFileManager.upload).not.toHaveBeenCalled();
  });

  it('does not take the place of a photo chosen after it', async() => {
    const {render, videoPreview, pickVideo, pickPhoto, chosen} = setup();
    await pickVideo();
    await pickPhoto();
    const photo = chosen();
    expect(videoPreview.isConnected).toBe(false);

    render.resolve({blob: clip, thumb: {blob: cover}});
    await pause(0);
    expect(chosen() === photo).toBe(true);
  });

  it.each([
    ['nothing', false],
    ['the photo chosen before it', true]
  ])('leaves %s chosen when it could not be rendered, and its upload fails', async(_, withPhoto) => {
    const {render, videoPreview, pickVideo, pickPhoto, chosen} = setup();
    if(withPhoto) await pickPhoto();
    const before = chosen();
    await pickVideo();
    expect(chosen()?.video).toBeTruthy();

    const failure = new Error('render');
    const upload = expect(chosen()!.video!()).rejects.toBe(failure);
    render.reject(failure);
    await upload;
    await pause(0);
    expect(mocks.toastError).toHaveBeenCalledOnce();
    expect(chosen() === before).toBe(true);
    expect(videoPreview.isConnected).toBe(false);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('is not uploaded when the upload was cancelled before the render ended', async() => {
    const {render, pickVideo, chosen} = setup();
    await pickVideo();
    expect(chosen()).toBeTruthy();

    const video = chosen()!.video!();
    const cancelled = expect(video).rejects.toMatchObject({type: 'UPLOAD_CANCELED'});
    video.cancel!();
    await cancelled;
    render.resolve({blob: clip, thumb: {blob: cover}});
    await pause(0);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('takes its preview away with the screen, and is still uploaded when that was saved', async() => {
    const {avatarEdit, render, videoPreview, pickVideo, chosen} = setup();
    await pickVideo();
    expect(chosen()).toBeTruthy();
    const video = chosen()!.video!();
    expect(videoPreview.isConnected).toBe(true);
    avatarEdit.clear();
    expect(videoPreview.isConnected).toBe(false);

    render.resolve({blob: clip, thumb: {blob: cover}});
    await expect(video).resolves.toMatchObject({_: 'inputFile'});
  });
});
