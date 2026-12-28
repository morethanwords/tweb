import {vi} from 'vitest';
import type {MyDocument} from '@appManagers/appDocsManager';
import {makeFileSendingManager, makeUpdates} from '@/tests/helpers/messageSending';

/** A document the server has already: sent by its id, with nothing uploaded */
export function makeDocument(id: string): MyDocument {
  return {
    _: 'document',
    id,
    access_hash: '0',
    file_reference: new Uint8Array(),
    mime_type: 'application/pdf',
    attributes: []
  } as any;
}

/**
 * A manager that sends documents, alone (`sendFile`) and as an album (`sendGrouped`). `answer` is what the server says
 * to the request that sends them
 */
export function makeDocumentSendingManager(answer: (method: string, params: any) => unknown = makeUpdates) {
  const sending = makeFileSendingManager(() => {
    throw new Error('nothing is uploaded');
  });
  const {manager, invokeApi} = sending;

  invokeApi.mockImplementation(async(method: string, params: any) => (
    method === 'messages.uploadMedia' ? {_: 'messageMediaEmpty'} : answer(method, params)
  ));
  Object.assign((manager as any).apiFileManager, {
    invokeApiWithReference: ({callback}: {callback: () => Promise<unknown>}) => callback()
  });
  (manager as any).appDocsManager = {getDoc: (): MyDocument | undefined => undefined};
  vi.spyOn(manager, 'makeDocumentAndMetaForSendingFile').mockReturnValue({attachType: 'document'} as any);

  /** What the requests of this method carried */
  const sent = (method: string): any[] => invokeApi.mock.calls.filter(([called]) => called === method).map(([, params]) => params);

  return {...sending, sent};
}
