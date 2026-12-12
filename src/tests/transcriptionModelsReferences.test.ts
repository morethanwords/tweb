import {describe, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {AppDocsManager} from '@appManagers/appDocsManager';
import AppTranscriptionModelsManager from '@appManagers/appTranscriptionModelsManager';
import {ReferencesStorage} from '@lib/storages/references';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';

const doc = (id: string, reference: number[]) => ({
  _: 'document', pFlags: {}, id, access_hash: '1', file_reference: reference, date: 0, dc_id: 2, size: 1945092,
  mime_type: 'application/gzip', attributes: [{_: 'documentAttributeFilename', file_name: 'silero_vad.onnx.gz'}]
});

function setup() {
  let issued = 0;
  const invokeApi = vi.fn(async(method: string, params: {version: number}): Promise<any> => {
    if(method !== 'messages.getTranscriptionModels') throw new Error('unexpected ' + method);
    ++issued;
    return [{_: 'transcriptionModel', document: doc('77', [issued, 77]), languages: ['silero-vad'], version: params.version}];
  });

  const references = new ReferencesStorage();
  const docs = new AppDocsManager();
  const models = new AppTranscriptionModelsManager();
  const managers = {
    apiManager: makeApiManagerMethods(invokeApi),
    apiFileManager: {cancelDownloadByReference: vi.fn()},
    appDocsManager: docs,
    appTranscriptionModelsManager: models,
    referencesStorage: references
  } as any;
  for(const manager of [references, docs, models]) {
    manager.setManagersAndAccountNumber(managers, 1);
  }
  Object.assign(docs, {docs: {}, altDocsByMainMediaDocument: {}});
  models.clear(true);
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);
  return {references, models, invokeApi};
}

describe('speech models\' file references', () => {
  test('the list is asked for once per version and kept; asked again when overwritten', async() => {
    const {models, invokeApi} = setup();
    const [first] = await models.getTranscriptionModels(6);
    await models.getTranscriptionModels(6);
    expect(invokeApi).toHaveBeenCalledTimes(1);
    expect(invokeApi.mock.calls[0].slice(0, 2)).toEqual(['messages.getTranscriptionModels', {version: 6}]);
    expect(first).toMatchObject({languages: ['silero-vad'], version: 6, document: {id: '77'}});
    await models.getTranscriptionModels(6, true);
    expect(invokeApi).toHaveBeenCalledTimes(2);
  });

  test('an expired reference asks for the list again with the same version and takes the same document\'s new one', async() => {
    const {references, models, invokeApi} = setup();
    const [{document}] = await models.getTranscriptionModels(6);
    expect([...document.file_reference]).toEqual([1, 77]);

    const renewed = await references.refreshReference([1, 77]);

    expect(invokeApi.mock.lastCall.slice(0, 2)).toEqual(['messages.getTranscriptionModels', {version: 6}]);
    expect(invokeApi).toHaveBeenCalledTimes(2);
    expect([...renewed]).toEqual([2, 77]);
    expect(renewed).toBe(document.file_reference);
  });

  test('a document the account does not have yet is looked for in the list asked anew', async() => {
    const {models, invokeApi} = setup();
    await models.getTranscriptionModels(6);
    expect(await models.getTranscriptionModelDocument(6, '77')).toMatchObject({id: '77'});
    expect(invokeApi).toHaveBeenCalledTimes(1);
    expect(await models.getTranscriptionModelDocument(6, '78')).toBeUndefined();
    expect(invokeApi).toHaveBeenCalledTimes(2);
  });
});
