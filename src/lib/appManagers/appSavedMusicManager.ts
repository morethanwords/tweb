import {Document, InputDocument, UserFull} from '@layer';
import {AppManager} from '@appManagers/manager';
import {MyDocument} from '@appManagers/appDocsManager';
import getDocumentInput from '@appManagers/utils/docs/getDocumentInput';
import {ReferenceContext} from '@lib/storages/references';
import countHash from '@helpers/long/countHash';
import assumeType from '@helpers/assumeType';

export type SavedMusicPage = {
  count: number,
  documents: MyDocument[]
};

// The ids list is only re-polled after this long — it exists to answer "is this track already in my
// profile?", and every mutation made from this client keeps it up to date locally anyway.
const RELOAD_IDS_EVERY = 30e3;

export default class AppSavedMusicManager extends AppManager {
  private myIds?: DocId[];
  private myIdsSet?: Set<DocId>;
  private myIdsPromise?: Promise<DocId[]>;
  private myIdsReceivedAt: number;
  private firstPages: Map<UserId, SavedMusicPage>;
  private lastTopDocId: Map<UserId, DocId | undefined>;

  protected after() {
    this.clear(true);
  }

  public clear = (init?: boolean) => {
    this.myIds = undefined;
    this.myIdsSet = undefined;
    this.myIdsPromise = undefined;
    this.myIdsReceivedAt = 0;
    this.firstPages = new Map();
    this.lastTopDocId = new Map();
  };

  // Keep a reference per track so a refresh works even when the track is beyond the first page.
  private saveDocs(userId: UserId, documents: Document[]) {
    return documents
    .map((doc) => this.appDocsManager.saveDoc(doc, {type: 'savedMusic', userId, docId: doc.id} as ReferenceContext))
    .filter((doc): doc is MyDocument => Boolean(doc));
  }

  public async getSavedMusic(userId: UserId, offset: number = 0, limit: number = 50): Promise<SavedMusicPage> {
    const cached = offset === 0 ? this.firstPages.get(userId) : undefined;
    const result = await this.apiManager.invokeApi('users.getSavedMusic', {
      id: this.appUsersManager.getUserInput(userId),
      offset,
      limit,
      hash: cached ? countHash(cached.documents.slice(0, limit).map((doc) => doc.id)) : 0
    });

    if(result._ === 'users.savedMusicNotModified') {
      return cached ?? {count: result.count, documents: []};
    }

    const page: SavedMusicPage = {count: result.count, documents: this.saveDocs(userId, result.documents)};
    if(offset === 0) {
      this.firstPages.set(userId, page);
    }

    return page;
  }

  public async getSavedMusicByIds(userId: UserId, docIds: DocId[]) {
    const documents = docIds
    .map((docId) => this.appDocsManager.getDoc(docId))
    .filter(Boolean)
    .map((doc) => getDocumentInput(doc));

    if(!documents.length) {
      return [];
    }

    const result = await this.apiManager.invokeApi('users.getSavedMusicByID', {
      id: this.appUsersManager.getUserInput(userId),
      documents
    });

    if(result._ === 'users.savedMusicNotModified') {
      return [];
    }

    return this.saveDocs(userId, result.documents);
  }

  public getMyIds(overwrite?: boolean): MaybePromise<DocId[]> {
    if(this.myIds && !overwrite && (Date.now() - this.myIdsReceivedAt) < RELOAD_IDS_EVERY) {
      return this.myIds;
    }

    return this.myIdsPromise ??= this.apiManager.invokeApiSingle('account.getSavedMusicIds', {
      hash: this.myIds ? countHash(this.myIds) : 0
    }).then((result) => {
      if(result._ === 'account.savedMusicIds') {
        this.setMyIds(result.ids);
      }

      this.myIdsReceivedAt = Date.now();
      return this.myIds ?? [];
    }).catch(() => {
      this.myIdsReceivedAt = Date.now();
      return this.myIds ?? [];
    }).finally(() => {
      this.myIdsPromise = undefined;
    });
  }

  public hasCachedMusic() {
    // The attachment menu also opens local files, so it can't wait for the refresh.
    void this.getMyIds();
    return !!this.myIds?.length;
  }

  private setMyIds(ids: DocId[]) {
    this.myIds = ids;
    this.myIdsSet = new Set(ids);
  }

  public async isInProfile(docId: DocId) {
    await this.getMyIds();
    return !!this.myIdsSet?.has(docId);
  }

  /**
   * `account.saveMusic` with a file_reference retry: the reference carried by a document found in
   * an old message can be stale, and refreshing it mutates the document in place, so the retry just
   * re-reads the input.
   */
  private invokeSaveMusic(doc: MyDocument, params: {unsave?: true, after_id?: InputDocument}) {
    return this.apiFileManager.invokeApiWithReference({
      context: doc,
      change: true,
      callback: () => this.apiManager.invokeApi('account.saveMusic', {
        ...params,
        id: getDocumentInput(doc)
      })
    });
  }

  public async saveMusic(docId: DocId) {
    const doc = this.appDocsManager.getDoc(docId);
    if(!doc) {
      return false;
    }

    await this.getMyIds();
    if(this.myIdsSet?.has(docId)) {
      return true;
    }

    // The ids move now (that's what flips the menu entry), but the update waits for the server:
    // a listener reacts by re-reading the playlist, which would still be the old one until then.
    const revert = this.mutateMyIds((ids) => [docId, ...ids]);

    try {
      await this.invokeSaveMusic(doc, {});
      this.applyMyTopSavedMusic(doc);
      return true;
    } catch(err) {
      revert();
      throw err;
    } finally {
      this.invalidateMyPlaylist();
    }
  }

  public async removeMusic(docId: DocId) {
    const doc = this.appDocsManager.getDoc(docId);
    if(!doc) {
      return false;
    }

    const revert = this.mutateMyIds((ids) => ids.filter((id) => id !== docId));

    try {
      await this.invokeSaveMusic(doc, {unsave: true});
      if(this.getKnownTopDocId() === docId) {
        this.forgetMyTopSavedMusic();
      }

      return true;
    } catch(err) {
      revert();
      throw err;
    } finally {
      this.invalidateMyPlaylist();
    }
  }

  /** Moves a track right after `afterDocId` (first when undefined), matching `account.saveMusic`'s `after_id`; the caller already reordered its own view, so this only syncs the ids cache and the server */
  public async reorderMusic(docId: DocId, afterDocId?: DocId) {
    const doc = this.appDocsManager.getDoc(docId);
    const afterDoc = afterDocId !== undefined ? this.appDocsManager.getDoc(afterDocId) : undefined;
    if(!doc || (afterDocId !== undefined && !afterDoc)) {
      return false;
    }

    const revert = this.mutateMyIds((ids) => {
      const without = ids.filter((id) => id !== docId);
      const anchorIdx = afterDocId !== undefined ? without.indexOf(afterDocId) : -1;
      without.splice(anchorIdx + 1, 0, docId);
      return without;
    });

    try {
      await this.invokeSaveMusic(doc, {after_id: afterDoc ? getDocumentInput(afterDoc) : undefined});
      if(!afterDoc) {
        this.applyMyTopSavedMusic(doc);
      } else if(this.getKnownTopDocId() === docId) {
        this.forgetMyTopSavedMusic();
      }

      // Only a failure needs announcing — the caller already shows the new order, and rebuilding
      // its list from the server would just undo the drag it is animating.
      this.invalidateMyPlaylist(false);
      return true;
    } catch(err) {
      revert();
      this.invalidateMyPlaylist();
      throw err;
    }
  }

  private invalidateMyPlaylist(dispatch = true) {
    const userId = this.rootScope.myId.toUserId();
    this.firstPages.delete(userId);
    // Our optimistic ids are in OUR order, which isn't the server's — so the next poll should go
    // out rather than sit on a hash the server will never match.
    this.myIdsReceivedAt = 0;
    dispatch && this.dispatchUpdate(userId);
  }

  private getKnownTopDocId() {
    return this.lastTopDocId.get(this.rootScope.myId.toUserId());
  }

  /**
   * userFull carries the top track alone and none arrives for a change of our own, so a mutation writes it.
   * The top comes from what the mutation did, never from `myIds`: the server returns those in an order of its own.
   */
  private applyMyTopSavedMusic(doc: MyDocument) {
    const userId = this.rootScope.myId.toUserId();
    // our own write must not read back as a change made somewhere else
    this.lastTopDocId.set(userId, doc.id);

    this.appProfileManager.modifyCachedFullUser(userId, (userFull) => {
      assumeType<UserFull.userFull>(userFull);
      if(userFull.saved_music?.id === doc.id) {
        return false;
      }

      userFull.saved_music = doc;
    });
  }

  private forgetMyTopSavedMusic() {
    const userId = this.rootScope.myId.toUserId();
    this.lastTopDocId.delete(userId);
    this.appProfileManager.refreshFullPeer(userId.toPeerId(false));
  }

  private mutateMyIds(mutate: (ids: DocId[]) => DocId[]) {
    const previous = this.myIds;
    this.setMyIds(mutate(previous ?? []));
    return () => {
      previous ? this.setMyIds(previous) : this.clearMyIds();
    };
  }

  private clearMyIds() {
    this.myIds = undefined;
    this.myIdsSet = undefined;
    this.myIdsReceivedAt = 0;
  }

  private dispatchUpdate(userId: UserId = this.rootScope.myId.toUserId()) {
    this.rootScope.dispatchEvent('saved_music_update', {peerId: userId.toPeerId(false)});
  }

  // The server sends only the top track in userFull, so a change to it invalidates the cached playlist.
  public applyTopSavedMusic(userId: UserId, doc: Document.document | undefined) {
    // `has` rather than a truthy check: "we have never seen this user" and "this user has no saved
    // music" are different states, and conflating them swallows the first track someone adds.
    const known = this.lastTopDocId.has(userId);
    const previous = this.lastTopDocId.get(userId);
    const docId = doc?.id;
    if(known && previous === docId) {
      return;
    }

    this.lastTopDocId.set(userId, docId);
    if(!known) {
      return;
    }

    this.firstPages.delete(userId);
    if(userId === this.rootScope.myId.toUserId()) {
      this.clearMyIds();
    }

    this.dispatchUpdate(userId);
  }
}
