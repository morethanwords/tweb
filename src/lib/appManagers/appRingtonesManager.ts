import type {Document} from '@layer';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {ReferenceContext} from '@lib/storages/references';
import {AppManager} from '@appManagers/manager';
import getDocumentInput from '@appManagers/utils/docs/getDocumentInput';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import noop from '@helpers/noop';
import {EXTENSION_MIME_TYPE_MAP} from '@environment/mimeTypeMap';

export type RingtonesLimits = {
  /** bytes */
  sizeMax: number,
  /** seconds */
  durationMax: number,
  savedCountMax: number
};

const RINGTONES_CONTEXT: ReferenceContext = {type: 'ringtones'};

export default class AppRingtonesManager extends AppManager {
  private ringtones: MyDocument[] | undefined;
  private promise: Promise<MyDocument[]> | undefined;

  protected after() {
    this.clear(true);

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateSavedRingtones: this.onUpdateSavedRingtones
    });
  }

  public clear = (init?: boolean) => {
    this.ringtones = undefined;
    this.promise = undefined;
  };

  private onUpdateSavedRingtones = () => {
    if(this.ringtones) {
      this.ringtones = undefined;
      this.requestSavedRingtones().catch(noop);
    }
  };

  private saveRingtoneDoc(doc: Document) {
    return this.appDocsManager.saveDoc(doc, RINGTONES_CONTEXT);
  }

  private setRingtones(ringtones: MyDocument[]) {
    this.ringtones = ringtones;
    this.rootScope.dispatchEvent('saved_ringtones', ringtones);
    return ringtones;
  }

  private async changeRingtones(change: (ringtones: MyDocument[]) => MyDocument[]) {
    const loaded = await this.getSavedRingtones();
    // * another change may have been made while the list was waited for
    this.setRingtones(change(this.ringtones ?? loaded));
  }

  public getSavedRingtones(): MaybePromise<MyDocument[]> {
    return this.ringtones ?? this.requestSavedRingtones();
  }

  public requestSavedRingtones() {
    return this.promise ??= forgetFailedRequest(
      this.apiManager.invokeApi('account.getSavedRingtones', {hash: 0}).then((result) => {
        this.promise = undefined;
        // * "not modified" for no hash is an empty list
        const docs = result._ === 'account.savedRingtones' ? result.ringtones : [];
        return this.setRingtones(docs.map((doc) => this.saveRingtoneDoc(doc)).filter((doc) => !!doc));
      }),
      () => this.promise,
      () => this.promise = undefined
    );
  }

  public async getLimits(): Promise<RingtonesLimits> {
    const appConfig = await this.apiManager.getAppConfig();
    return {
      sizeMax: appConfig.ringtone_size_max ?? 100 * 1024,
      durationMax: appConfig.ringtone_duration_max ?? 5,
      savedCountMax: appConfig.ringtone_saved_count_max ?? 100
    };
  }

  /** A chat's sound outlives the ringtone it names: one the list no longer has may still be known by its id */
  private async getRingtone(docId: DocId) {
    await this.getSavedRingtones();
    return this.appDocsManager.getDoc(docId);
  }

  public async getRingtoneFile(docId: DocId): Promise<Blob | undefined> {
    const doc = await this.getRingtone(docId);
    if(!doc) {
      return;
    }

    return this.appDocsManager.downloadDoc(doc);
  }

  private addRingtone(doc: MyDocument) {
    return this.changeRingtones((ringtones) => [doc, ...ringtones.filter((ringtone) => ringtone.id !== doc.id)]);
  }

  public async uploadRingtone(file: File) {
    const inputFile = await this.apiFileManager.upload({file, fileName: file.name});
    const document = await this.apiManager.invokeApi('account.uploadRingtone', {
      file: inputFile,
      file_name: file.name,
      mime_type: file.type || EXTENSION_MIME_TYPE_MAP.mp3
    });

    const doc = this.saveRingtoneDoc(document);
    if(!doc) {
      throw new Error('no document');
    }

    await this.addRingtone(doc);
    return doc;
  }

  private invokeSaveRingtone(doc: MyDocument, unsave: boolean) {
    return this.apiFileManager.invokeApiWithReference({
      context: doc,
      change: true,
      callback: () => this.apiManager.invokeApi('account.saveRingtone', {
        id: getDocumentInput(doc),
        unsave
      })
    });
  }

  /** tdesktop's `AddSaveSoundForNotifications` */
  public async canSaveRingtone(docId: DocId) {
    const doc = this.appDocsManager.getDoc(docId);
    if(!doc || (doc.type !== 'audio' && doc.type !== 'voice')) {
      return false;
    }

    const limits = await this.getLimits();
    if((doc.size ?? 0) > limits.sizeMax || (doc.duration ?? 0) > limits.durationMax) {
      return false;
    }

    // * a menu asks: it does not wait for the list, and saving a sound already in it does no harm
    if(!this.ringtones) {
      this.requestSavedRingtones().catch(noop);
      return true;
    }

    return this.ringtones.length < limits.savedCountMax && !this.ringtones.some((ringtone) => ringtone.id === docId);
  }

  /** The server may have to make a sound of it first, which is then the one in the list */
  public async saveRingtone(docId: DocId) {
    const doc = this.appDocsManager.getDoc(docId);
    if(!doc) {
      throw new Error('no document');
    }

    const result = await this.invokeSaveRingtone(doc, false);
    // * the message's document is the ringtone's now too: its reference is refreshed by the list as well
    const saved = this.saveRingtoneDoc(result._ === 'account.savedRingtoneConverted' ? result.document : doc);
    if(saved) {
      await this.addRingtone(saved);
    }
  }

  public async deleteRingtone(docId: DocId) {
    const doc = await this.getRingtone(docId);
    if(!doc) {
      return;
    }

    await this.invokeSaveRingtone(doc, true);
    await this.changeRingtones((ringtones) => ringtones.filter((ringtone) => ringtone.id !== docId));
  }
}
