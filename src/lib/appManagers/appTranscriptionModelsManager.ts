/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {Document} from '@layer';
import {AppManager} from '@appManagers/manager';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {ReferenceContext} from '@lib/storages/references';
import forgetFailedRequest from '@helpers/forgetFailedRequest';

export type TranscriptionModelInfo = {
  document: MyDocument,
  languages: string[],
  version: number
};

export default class AppTranscriptionModelsManager extends AppManager {
  private lists: Map<number, Promise<TranscriptionModelInfo[]>>;

  protected after() {
    this.clear(true);
  }

  public clear = (init?: boolean) => {
    this.lists = new Map();
  };

  public getTranscriptionModels(version: number, overwrite?: boolean): Promise<TranscriptionModelInfo[]> {
    if(overwrite) {
      this.lists.delete(version);
    }

    let promise = this.lists.get(version);
    if(promise) {
      return promise;
    }

    const context: ReferenceContext = {type: 'transcriptionModels', version};
    promise = forgetFailedRequest(this.apiManager.invokeApiSingleProcess({
      method: 'messages.getTranscriptionModels',
      params: {version},
      processResult: (models) => {
        return models.map((model) => ({
          document: this.appDocsManager.saveDoc(model.document as Document, context),
          languages: model.languages,
          version: model.version
        })).filter((model) => model.document);
      }
    }), () => this.lists.get(version), () => this.lists.delete(version));
    this.lists.set(version, promise);
    return promise;
  }

  // Model catalogs are shared on the device, but downloads and file-reference refreshes need the document from this account's response.
  public async getTranscriptionModelDocument(version: number, documentId: DocId): Promise<MyDocument | undefined> {
    const find = (models: TranscriptionModelInfo[]) => models.find((model) => model.document.id === documentId)?.document;
    const document = find(await this.getTranscriptionModels(version));
    return document || find(await this.getTranscriptionModels(version, true));
  }
}
