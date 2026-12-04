import {toastNew} from '@components/toast';
import getFileNameForUpload from '@helpers/getFileNameForUpload';
import getFileMimeType from '@helpers/files/getFileMimeType';
import {ChatInputEditor} from '@components/chat/inputEditor';
import reconcileRichMediaUploads from '@components/chat/inputEditor/reconcileUploads';
import {canStartRichMediaUpload, isRichMediaInsertSelectionCurrent, RichMediaItemInsertAction} from '@components/chat/inputEditor/mediaPaste';
import prepareRichMediaUpload from '@components/chat/inputEditor/prepareRichMediaUpload';
import {getRichMessageMediaFileType, groupRichMessageMediaEntries, normalizeRichMessageMediaFile} from '@helpers/files/richMessageMediaInsertPolicy';
import type {ChatInputRichMediaUploadItem} from '@components/chat/inputEditor/types';
import {createRichMediaPreviewUrl} from '@components/chat/inputEditor/mediaPreviewUrl';
import type {PreparedRichMessageMedia, SendFileDetails, UploadedRichMessageMedia} from '@appManagers/appMessagesManager';
import {loadRichMediaPreview} from '@components/richMessageInput/mediaPreview';
import {isAnimatedWebp} from '@lib/webp/container';

export type RichMediaUploadTaskItem = ChatInputRichMediaUploadItem & {
  /** Bumped by every start and by a cancel, so a superseded run drops its result. */
  attempt: number,
  /** What goes up: the file as prepared for it */
  details?: SendFileDetails,
  file: File,
  /**
   * Owned by the `run` that started this item. The presented state is not a
   * claim of ownership: an item still preparing when a sibling fails must not
   * be uploaded a second time by the retry.
   */
  inFlight?: boolean,
  previewUrl: string,
  releasePreviewUrl: () => void,
  uploaded?: UploadedRichMessageMedia,
  uploadingFileName?: string
};

export type RichMediaUploadSession = {
  isCurrent: () => boolean,
  // `asFile`: the file goes as a file block
  authorize: (files: {file: File, asFile: boolean}[]) => Promise<boolean>,
  // `asFile`: a file block (`uploadRichMessageMedia`)
  prepare: (details: SendFileDetails, fileName: string, asFile?: boolean) => Promise<PreparedRichMessageMedia>,
  upload: (details: SendFileDetails, fileName: string, asFile?: boolean) => Promise<UploadedRichMessageMedia>,
  cancel: (fileName: string) => void
};

// a file or an audio is a row, drawn as a bubble draws one: from the local document its upload is
// prepared with, the upload shown and cancelled by the row
const isRowItem = (item: RichMediaUploadTaskItem) => item.type === 'audio' || item.type === 'document';

export type RichMediaUploadServices = {
  capture: () => RichMediaUploadSession,
  subscribeProgress?: (callback: (progress: {fileName: string, done: number, total: number}) => void) => () => void
};

type RichMediaUploadTask = {
  editor: ChatInputEditor,
  id: string,
  items: RichMediaUploadTaskItem[],
  session: RichMediaUploadSession,
  /** Cancelled by the user, kept while Undo can bring the media back. */
  stopped?: boolean
};

let richMediaUploadId = 0;

export default class RichMediaUploads {
  private tasks = new Map<string, RichMediaUploadTask>();
  private uploadsByFileName = new Map<string, {item: RichMediaUploadTaskItem, task: RichMediaUploadTask}>();
  private unsubscribe: VoidFunction;
  private destroyed = false;

  constructor(private options: {
    getEditor: () => ChatInputEditor,
    isExpanded: () => boolean,
    services: RichMediaUploadServices
  }) {
    this.unsubscribe = options.services.subscribeProgress?.((progress) => {
      const upload = this.uploadsByFileName.get(progress.fileName);
      if(!upload) return;
      const {item, task} = upload;
      item.progress = progress.total ? Math.max(0, Math.min(1, progress.done / progress.total)) : 0;
      item.state = progress.total && progress.done >= progress.total ? 'processing' : 'uploading';
      if(!this.update(task)) this.reconcile();
    });
  }

  private get editor() {return this.options.getEditor();}
  private get expanded() {return this.options.isExpanded();}
  public get pendingTasks() {return this.tasks.size;}

  public rebindEditor() {
    this.tasks.forEach((task) => {task.editor = this.editor; this.update(task);});
    this.reconcile();
  }

  public handleAction(action: 'remove' | 'retry', uploadId: string) {
    const task = this.tasks.get(uploadId);
    if(!task) return;
    if(action === 'remove') return this.stop(task);
    this.restart(task, task.items.filter((item) => (
      !item.uploaded && !item.inFlight && item.state === 'error'
    )));
  }

  public clear() {
    [...this.tasks.values()].forEach((task) => this.cancel(task, false));
  }

  public destroy() {
    this.destroyed = true;
    this.unsubscribe?.();
    this.clear();
  }

  private presentation(task: RichMediaUploadTask) {
    return task.items.map(({
      document,
      duration,
      fileName,
      fileSize,
      height,
      id,
      mimeType,
      progress,
      state,
      type,
      uploadingFileName,
      width
    }) => ({
      document,
      duration,
      fileName,
      fileSize,
      height,
      id,
      mimeType,
      progress,
      state,
      type,
      uploadingFileName: document ? uploadingFileName : undefined,
      width
    }));
  }

  private update(task: RichMediaUploadTask) {
    return task.editor.updateRichMediaUpload(
      task.id,
      this.presentation(task)
    );
  }

  private cleanup(task: RichMediaUploadTask) {
    if(this.tasks.get(task.id) !== task) return;
    this.tasks.delete(task.id);
    task.items.forEach((item) => {
      if(item.uploadingFileName) {
        this.uploadsByFileName.delete(item.uploadingFileName);
      }
      item.releasePreviewUrl();
    });
  }

  private restart(task: RichMediaUploadTask, items: RichMediaUploadTaskItem[]) {
    items.forEach((item) => {
      item.progress = 0;
      item.state = 'preparing';
      item.uploadingFileName = undefined;
      item.document = undefined;
    });
    this.update(task);
    void this.run(task);
  }

  /**
   * The user's cancel. The transfer stops and the media leaves the document as
   * an undoable edit; the task keeps its files for as long as history can bring
   * the media back (`reconcile`), and starts over if it does.
   */
  private stop(task: RichMediaUploadTask) {
    task.stopped = true;
    task.items.forEach((item) => {
      if(item.uploaded) return;
      ++item.attempt;
      item.inFlight = false;
      if(!item.uploadingFileName) return;
      this.uploadsByFileName.delete(item.uploadingFileName);
      void task.session.cancel(item.uploadingFileName);
      item.uploadingFileName = undefined;
    });
    task.editor.cancelRichMediaUpload(task.id);
  }

  private resume(task: RichMediaUploadTask) {
    task.stopped = false;
    if(!task.session.isCurrent()) {
      this.cancel(task);
      return;
    }
    this.restart(task, task.items.filter((item) => !item.uploaded));
  }

  private cancel(task: RichMediaUploadTask, removeNode = true) {
    task.items.forEach((item) => {
      if(!item.uploadingFileName) return;
      this.uploadsByFileName.delete(item.uploadingFileName);
      void task.session.cancel(item.uploadingFileName);
    });
    if(removeNode) task.editor.removeRichMediaUpload(task.id);
    this.cleanup(task);
  }

  public reconcile() {
    const editor = this.editor;
    if(!editor) return;
    reconcileRichMediaUploads(editor, this.tasks, {
      cancel: (task, removeNode) => this.cancel(task, removeNode),
      complete: (task) => this.cleanup(task),
      update: (task) => task.stopped ? this.resume(task) : this.update(task)
    });
  }

  private async uploadItem(
    task: RichMediaUploadTask,
    item: RichMediaUploadTaskItem
  ) {
    const attempt = ++item.attempt;
    const isCurrent = () => this.tasks.get(task.id) === task && item.attempt === attempt;
    item.inFlight = true;
    item.progress = 0;
    item.state = 'preparing';
    this.update(task);
    try {
      if(!isRowItem(item)) await this.prepareItem(item);
      else if(!item.document) await this.prepareRow(task.session, item, isCurrent);
      if(!isCurrent()) return;
      const {uploadingFileName} = item;
      item.state = 'uploading';
      this.uploadsByFileName.set(uploadingFileName, {item, task});
      this.update(task);
      const uploaded = await task.session.upload(item.details, uploadingFileName, item.type === 'document');
      if(!isCurrent()) return;
      item.uploaded = uploaded;
      this.uploadsByFileName.delete(uploadingFileName);
      item.progress = 1;
      item.state = 'ready';
      this.update(task);
    } catch(err) {
      if(!isCurrent()) return;
      if(item.uploadingFileName) {
        this.uploadsByFileName.delete(item.uploadingFileName);
      }
      // cancelled where a bubble's is, by its row: as the editor's own cancel does
      if((err as ApiError)?.type === 'UPLOAD_CANCELED') {
        this.stop(task);
        return;
      }
      console.error('rich message media upload error', err);
      item.state = 'error';
      this.update(task);
    } finally {
      if(item.attempt === attempt) item.inFlight = false;
    }
  }

  private async prepareItem(item: RichMediaUploadTaskItem) {
    const details = await prepareRichMediaUpload(item.file, item.type);
    const uploadFile = details.file;
    if(!(uploadFile instanceof File) && !(uploadFile instanceof Blob)) {
      throw new Error('RICH_MESSAGE_MEDIA_FILE_REQUIRED');
    }
    item.details = details;
    item.duration = details.duration;
    item.height = details.height;
    item.mimeType = getFileMimeType(uploadFile);
    item.width = details.width;
    return item.uploadingFileName = getFileNameForUpload(uploadFile);
  }

  /** A row's upload prepared: the local document the row is drawn from. */
  private async prepareRow(
    session: RichMediaUploadSession,
    item: RichMediaUploadTaskItem,
    isCurrent: () => boolean = () => true
  ) {
    const uploadingFileName = await this.prepareItem(item);
    const {document} = await session.prepare(item.details, uploadingFileName, item.type === 'document');
    // given up while it was prepared (a cleared composer, a newer attempt): its cancel found no
    // upload yet, and nothing else will let this one go
    if(!isCurrent()) {
      void session.cancel(uploadingFileName);
      return;
    }
    item.document = document;
  }

  private async run(task: RichMediaUploadTask) {
    await Promise.all(task.items.filter((item) => (
      !item.uploaded && !item.inFlight
    )).map((item) => this.uploadItem(task, item)));
    if(this.tasks.get(task.id) !== task || task.stopped) return;
    if(task.items.some((item) => !item.uploaded)) {
      this.update(task);
      return;
    }
    if(
      this.editor !== task.editor ||
      !task.session.isCurrent()
    ) {
      this.cancel(task);
      return;
    }
    this.reconcile();
  }

  public async insert(
    files: File[],
    selection: ReturnType<ChatInputEditor['captureSelection']>,
    itemAction?: RichMediaItemInsertAction,
    asFile?: boolean
  ) {
    const editor = this.editor;
    const session = this.options.services.capture();
    const isCurrent = () => !this.destroyed && session.isCurrent() && this.editor === editor &&
      canStartRichMediaUpload(this.expanded, itemAction);
    if(
      !editor ||
      !files.length ||
      !isCurrent()
    ) return false;
    const selectionIsCurrent = () => isRichMediaInsertSelectionCurrent(
      selection,
      editor.captureSelection().revision
    );
    if(!selectionIsCurrent()) {
      toastNew({langPackKey: 'RichMessage.Error.InsertTargetChanged'});
      return false;
    }
    const entries = await Promise.all(files.map(async(inputFile) => {
      const file = normalizeRichMessageMediaFile(inputFile);
      const mimeType = getFileMimeType(file);
      let type = getRichMessageMediaFileType(mimeType, file.name, asFile);
      // * a photo is one still picture: an animated one goes in as a file, keeping its animation - but for a picture
      // * put into a collage or a slideshow, a layout of pictures, or in place of a block's picture, where it stays one,
      // * of its first frame
      if(type === 'photo' && !itemAction && await isAnimatedWebp(file)) {
        type = 'document';
      }

      return {file, mimeType, type};
    }));
    if(!isCurrent()) return false;
    // a collage or a slideshow takes photos and videos only
    if(itemAction && entries.some(({type}) => type !== 'photo' && type !== 'video')) {
      toastNew({langPackKey: 'RichMessage.Error.UnsupportedContent'});
      return false;
    }

    const allowed = await session.authorize(entries.map(({file, type}) => ({file, asFile: type === 'document'})));
    if(!allowed || !isCurrent()) return false;
    if(!selectionIsCurrent()) {
      toastNew({langPackKey: 'RichMessage.Error.InsertTargetChanged'});
      return false;
    }

    const groups = itemAction ? [entries] : groupRichMessageMediaEntries(entries);

    const tasks = groups.map((group): RichMediaUploadTask => {
      const id = `rich-media-upload-${Date.now()}-${++richMediaUploadId}`;
      const items = group.map((entry, index): RichMediaUploadTaskItem => {
        const preview = createRichMediaPreviewUrl(entry.file);
        return {
          attempt: 0,
          file: entry.file,
          fileName: entry.file.name,
          fileSize: entry.file.size,
          id: `${id}-${index}`,
          mimeType: entry.mimeType,
          previewUrl: preview.url,
          progress: 0,
          releasePreviewUrl: preview.release,
          state: 'preparing',
          type: entry.type
        };
      });
      return {editor, id, items, session};
    });
    // what never went in: its previews, and the uploads prepared for its rows
    const releaseTaskPreviews = () => {
      tasks.forEach((task) => {
        task.items.forEach((item) => {
          item.releasePreviewUrl();
          if(item.document) session.cancel(item.uploadingFileName);
        });
      });
    };
    // a row goes in drawn from the start, its upload prepared with it; every one settles before any
    // is given up — a row prepared after the cleanup would keep its upload with nothing to cancel it
    const prepared = await Promise.allSettled(tasks.flatMap((task) => task.items.map((item) => (
      isRowItem(item) ? this.prepareRow(session, item) : loadRichMediaPreview(item)
    ))));
    const failed = prepared.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    if(failed) {
      console.error('rich message media preview error', failed.reason);
      releaseTaskPreviews();
      if(isCurrent()) toastNew({langPackKey: 'RichMessage.Error.UnsupportedContent'});
      return false;
    }
    if(!isCurrent()) {
      releaseTaskPreviews();
      return false;
    }
    if(!selectionIsCurrent()) {
      releaseTaskPreviews();
      toastNew({langPackKey: 'RichMessage.Error.InsertTargetChanged'});
      return false;
    }
    const uploadOptions = tasks.map((task) => ({
      action: itemAction?.action,
      activeIndex: itemAction?.activeIndex,
      grouped: task.items.length > 1,
      id: task.id,
      items: this.presentation(task),
      previewUrls: task.items.map((item) => item.previewUrl),
      selection
    }));
    const began = itemAction ?
      editor.beginRichMediaUpload(uploadOptions[0]) :
      editor.beginRichMediaUploads(uploadOptions);
    if(!began) {
      releaseTaskPreviews();
      toastNew({langPackKey: 'Error.AnError'});
      return false;
    }

    tasks.forEach((task) => {
      this.tasks.set(task.id, task);
    });
    tasks.forEach((task) => void this.run(task));
    return true;
  }
}
