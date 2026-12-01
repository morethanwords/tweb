import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  onFinish: undefined as (arg: any) => any
}));

vi.mock('@helpers/getFileAndOpenEditor', () => ({
  getFileAndOpenEditor: (opts: any) => {
    mocks.onFinish = opts.onFinish;
  }
}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers}));
vi.mock('@lib/appDownloadManager', () => ({default: {upload: () => Promise.resolve({_: 'inputFile'})}}));
vi.mock('@components/icon', () => ({default: (): HTMLElement => document.createElement('span')}));
vi.mock('@components/button', () => ({default: (): HTMLElement => document.createElement('button')}));
vi.mock('@components/mediaEditor/renderProgressCircle', () => ({default: (): null => null}));
vi.mock('@components/mediaEditor/utils', () => ({snapToViewport: () => {}}));
vi.mock('@components/mediaEditor/finalRender/createFinalResult', () => ({}));
vi.mock('@environment/webpSupport', () => ({default: true}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@helpers/animateImageToTarget', () => ({animateImageToTarget: () => {}}));

import {pickAvatarAndUpload} from '@components/avatarEdit';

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
    await expect(mocks.onFinish({editorResult: result})).resolves.toBeUndefined();

    expect(managers.appProfileManager.uploadProfilePhoto).toHaveBeenCalled();
    expect(onUploaded).not.toHaveBeenCalled();
    expect(onUploadFailed).toHaveBeenCalledTimes(1);
  });
});
