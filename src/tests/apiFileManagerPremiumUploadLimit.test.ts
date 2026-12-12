import {describe, expect, it, vi} from 'vitest';
import {ApiFileManager} from '@appManagers/apiFileManager';
import EventListenerBase from '@helpers/eventListenerBase';

const APP_CONFIG = {
  upload_max_fileparts_default: 4000,
  upload_max_fileparts_premium: 8000
} as MTAppConfig;

function makeFileManager() {
  const rootScope = Object.assign(new EventListenerBase<{
    app_config: (appConfig: MTAppConfig) => void,
    premium_toggle: (isPremium: boolean) => Promise<void>
  }>(), {premium: false});
  const dispatch = (name: 'app_config' | 'premium_toggle', arg: any) => Promise.all(rootScope.dispatchResultableEvent(name, arg));

  const fileManager = Object.create(ApiFileManager.prototype) as ApiFileManager;
  Object.assign(fileManager as any, {
    rootScope,
    apiManager: {getAppConfig: vi.fn(() => Promise.resolve(APP_CONFIG))}
  });
  (fileManager as any).after();

  const getMaxUploadParts = (): number => (fileManager as any).maxUploadParts;
  const getMaxDownloadParts = (): number => (fileManager as any).maxDownloadParts;
  return {rootScope, dispatch, getMaxUploadParts, getMaxDownloadParts};
}

describe('the upload limit', () => {
  it('follows the app config by the account\'s Premium', async() => {
    const {rootScope, dispatch, getMaxUploadParts} = makeFileManager();
    await dispatch('app_config', APP_CONFIG);
    expect(getMaxUploadParts()).toBe(4000);

    rootScope.premium = true;
    await dispatch('app_config', APP_CONFIG);
    expect(getMaxUploadParts()).toBe(8000);
  });

  it('changes as soon as Premium is bought or gone', async() => {
    const {rootScope, dispatch, getMaxUploadParts} = makeFileManager();
    await dispatch('app_config', APP_CONFIG);

    rootScope.premium = true;
    await dispatch('premium_toggle', true);
    expect(getMaxUploadParts()).toBe(8000);

    rootScope.premium = false;
    await dispatch('premium_toggle', false);
    expect(getMaxUploadParts()).toBe(4000);
  });

  it('stays at the defaults when the app config does not carry its part limits', async() => {
    const {rootScope, dispatch, getMaxUploadParts, getMaxDownloadParts} = makeFileManager();
    await dispatch('app_config', {} as MTAppConfig);
    expect(getMaxUploadParts()).toBe(4000);
    expect(getMaxDownloadParts()).toBe(8000);

    rootScope.premium = true;
    await dispatch('app_config', {} as MTAppConfig);
    expect(getMaxUploadParts()).toBe(8000);
  });
});
