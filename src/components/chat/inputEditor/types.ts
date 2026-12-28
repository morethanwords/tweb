import type {JSONContent} from '@tiptap/core';
import type {
  Document,
  InputRichMessage,
  MessageEntity,
  PageBlock,
  Photo,
  RichMessage
} from '@layer';
import type {RichMessageLimits} from '@appManagers/utils/richMessage/richMessageLimits';
import type {MarkdownType} from '@helpers/dom/getRichElementValue';
import type {InputFormattingTypes} from '@helpers/dom/getInputFormattingTypes';
import type {InstantViewHeadingLevel} from '@components/instantViewFormatting';
import type {ButtonBackground, ButtonRowAlign} from '@components/wrappers/buttonTypes';
import type {ChatInputHistoryStep} from '@components/chat/inputEditor/history';

export type TiptapMarks = NonNullable<JSONContent['marks']>;
export type TiptapMark = TiptapMarks[number];

export type ChatInputEditorSelection = {
  backward?: true,
  from: number,
  revision?: number,
  to: number,
  type?: 'all' | 'cell' | 'node'
};

export type ChatInputRichMediaItemPosition = {
  activeIndex: number,
  from: number,
  to: number
};

export type ChatInputSelectedMath = {
  block: boolean,
  source: string
};

export type ChatInputSelectedLink = {
  from: number,
  text: string,
  to: number,
  url: string
};

export type ChatInputEditorSnapshot = {
  doc: JSONContent,
  editable: boolean,
  focused: boolean,
  richMessageOptions?: {
    noAutolink?: boolean,
    rtl?: boolean
  },
  selection: ChatInputEditorSelection
};

export type ChatInputMarkupState = {
  fully: boolean,
  partly: boolean
};

export type ChatInputEditorMode = 'plain' | 'rich';

export type ChatInputEditorOptions = {
  enableBlockSelection?: boolean,
  plainOnly?: boolean,
  singleLine?: boolean,
  /**
   * The formatting a plain field declares (`getInputFormattingTypes`); its schema
   * leaves out the rest. Everything a plain message carries when not given.
   */
  formatting?: InputFormattingTypes,
  isNewLineShortcutPressed?: (event: KeyboardEvent) => boolean,
  onCodeBlockLanguagePicker?: (element: HTMLElement) => void,
  onLinkEditor?: (selection: ChatInputEditorSelection) => void,
  onKeyDown?: (event: KeyboardEvent) => boolean,
  onStateChange?: () => void,
  /**
   * Text pasted (not as plain text, not dropped), once it is in. A field given it takes Markdown in the text as what it
   * formats where its schema holds that, as tdesktop's editor does — there to offer it back as text.
   */
  onTextPaste?: (paste: ChatInputTextPaste) => void,
  /** False while a paste goes in as it would without `onTextPaste`, which is not told of it. */
  takesTextPaste?: () => boolean,
  /** What a message the field sends may hold (the server's), which Markdown pasted into it is held to. */
  richMessageLimits?: () => RichMessageLimits
};

export type ChatInputTextPaste = {
  /** Which paste it is, for `replaceLastPaste`. */
  id: number,
  text: string,
  /** The Markdown in it. */
  message: RichMessage.richMessage,
  /** It went in with its Markdown formatting applied, as a step of Undo of its own. */
  markdown: boolean
};

export type ChatInputReplaceOptions = {
  /** the step of Undo the change joins (`beginHistoryStep`) instead of the one typing would put it in */
  historyStep?: ChatInputHistoryStep,
  /** `false`: the focus stays where it is, and the caret moves only in the document. */
  focus?: boolean,
  /**
   * `true`: a text of several lines splits the line it goes into, as typing it would — its first
   * line continues the text before the range and its last the text after it — instead of standing
   * as paragraphs of its own.
   */
  joinLines?: boolean
};

export type ChatInputEditorInputEvent = Event & {
  chatInputEditorStructuralChange?: true,
  chatInputEditorUserInput?: true
};

export type ChatInputFormatting =
  | 'bulletList'
  | 'buttonRow'
  | 'codeBlock'
  | 'details'
  | 'divider'
  | 'footer'
  | 'heading'
  | 'inlineButton'
  | 'math'
  | 'orderedList'
  | 'pullquote'
  | 'taskList';

export type ChatInputTableOptions = {
  columns?: number,
  rows?: number,
  withHeaderRow?: boolean
};

export type ChatInputOrderedListState = {
  itemType?: string,
  itemValue?: number,
  reversed: boolean,
  start: number,
  type?: string
};

export type ChatInputPullquoteOptions = {
  caption?: string,
  text?: string
};

export type ChatInputDetailsOptions = {
  body?: string,
  open?: boolean,
  title?: string
};

export type ChatInputRichButtonAction = 'url' | 'copy' | 'userProfile' | 'disabled';
export type ChatInputRichButtonColor = ButtonBackground;
export type ChatInputButtonRowAlign = ButtonRowAlign;

export type ChatInputRichButton = {
  text: string,
  action: ChatInputRichButtonAction,
  url?: string,
  copyText?: string,
  userId?: UserId,
  color?: ChatInputRichButtonColor,
  // an inline button may be drawn as a link instead of a button; kept as it came
  link?: boolean
};

export type ChatInputRichButtonOptions = ChatInputRichButton & {
  separateLine?: boolean
};

export type ChatInputFooterOptions = {
  entities?: MessageEntity[],
  text?: string
};

export type ChatInputMapOptions = {
  accuracyRadius?: number,
  caption?: string,
  captionEntities?: MessageEntity[],
  credit?: string,
  creditEntities?: MessageEntity[],
  height?: number,
  latitude: number,
  longitude: number,
  width?: number,
  zoom?: number
};

// a file is a document row, as an audio is: one per block, never in a collage
export type ChatInputRichMediaType = 'audio' | 'document' | 'photo' | 'video';

export type ChatInputRichMedia = {
  document?: Document.document,
  photo?: Photo.photo,
  previewUrl?: string,
  spoiler?: boolean,
  type: ChatInputRichMediaType
};

export type ChatInputRichMediaLayout = 'collage' | 'slideshow';

export type ChatInputRichMediaOptions = {
  caption?: string,
  captionEntities?: MessageEntity[],
  grouped?: boolean
};

export type ChatInputRichMediaUploadItem = {
  document?: Document.document,
  duration?: number,
  fileName?: string,
  fileSize?: number,
  height?: number,
  id: string,
  mimeType?: string,
  progress: number,
  state: 'error' | 'preparing' | 'processing' | 'ready' | 'uploading',
  type: ChatInputRichMediaType,
  uploadingFileName?: string,
  width?: number
};

export type ChatInputRichMediaUploadOptions = {
  action?: 'add' | 'replace',
  activeIndex?: number,
  grouped?: boolean,
  id: string,
  items: ChatInputRichMediaUploadItem[],
  previewUrls: string[],
  selection: ChatInputEditorSelection
};

export type ChatInputOpaqueRichBlock =
  PageBlock.pageBlockFooter |
  PageBlock.pageBlockDivider |
  PageBlock.pageBlockAnchor |
  PageBlock.inputPageBlockMap;

export type ChatInputRichMessage = {
  input: InputRichMessage.inputRichMessage,
  output: RichMessage
};

export interface ChatInputEditor {
  readonly input: HTMLElement;
  readonly isComposing: boolean;
  readonly plainOnly: boolean;

  applyMarkup(options: {
    type: MarkdownType,
    href?: string,
    dateSuffix?: string
  }): boolean;
  addTableColumnAfter(): boolean;
  addTableColumnBefore(): boolean;
  addTableRowAfter(): boolean;
  addTableRowBefore(): boolean;
  addRichMediaItems(position: number, activeIndex: number, media: ChatInputRichMedia[]): boolean;
  beginRichMediaUpload(options: ChatInputRichMediaUploadOptions): boolean;
  beginRichMediaUploads(options: ChatInputRichMediaUploadOptions[]): boolean;
  canInsertTable(options?: ChatInputTableOptions): boolean;
  canApplyFormatting(type: ChatInputFormatting): boolean;
  canApplyMarkup(type: MarkdownType): boolean;
  canMergeTableCells(): boolean;
  canRedo(): boolean;
  canSplitTableCell(): boolean;
  canUndo(): boolean;
  canGroupSelectedRichMedia(): boolean;
  canUseSeparateLineMath(): boolean;
  captureSelection(): ChatInputEditorSelection;
  captureSelectionAtPoint(clientX: number, clientY: number): ChatInputEditorSelection;
  deleteTable(): boolean;
  deleteTableColumn(): boolean;
  deleteTableRow(): boolean;
  deleteBackward(): boolean;
  destroy(): void;
  focus(): void;
  /**
   * The caret at the end of the draft. `afterBlock`: a draft that ends in a table, a photo, a map or a block with no
   * text (a divider) gets it on the line after that block (the technical trailing paragraph), not in its last cell or
   * caption nor on the block itself - for what is added after the draft, as dictation does
   */
  focusAtEnd(focus?: boolean, afterBlock?: boolean): void;
  getDocument(): JSONContent;
  getMode(): ChatInputEditorMode;
  supportsMarkup(type: MarkdownType): boolean;
  getLegacyValueIfLossless(): {
    value: string,
    entities: MessageEntity[]
  } | undefined;
  getCodeBlockLanguage(element?: HTMLElement): string | undefined;
  getMarkupState(type: MarkdownType): ChatInputMarkupState;
  getOrderedListState(): ChatInputOrderedListState | undefined;
  getBlockquoteCaption(): string | undefined;
  isRichQuoteSelected(): boolean;
  getPendingRichMediaUploadIds(): string[];
  getReferencedRichMediaUploadIds(): string[] | undefined;
  getRichMessage(options?: {draft?: boolean}): ChatInputRichMessage;
  /**
   * The content as a plain message (`richMessageToPlainMessage`), where it holds what only a rich
   * message carries; undefined where it is a plain message already.
   */
  getPlainMessage(): {text: string, entities: MessageEntity[]} | undefined;
  /** Leaves only what a plain message carries, as one step undo takes back: Android's Remove Formatting. */
  convertToPlainMessage(): boolean;
  getSelectedRichMessage(): ChatInputRichMessage | undefined;
  getSelectedLink(): ChatInputSelectedLink | undefined;
  getSelectedMap(): ChatInputMapOptions | undefined;
  getSelectedMath(): ChatInputSelectedMath | undefined;
  getSelectedText(): string;
  getSelectedRichValue(): {value: string, entities: MessageEntity[]};
  getTableTitle(): string | undefined;
  hasPendingRichMediaUploads(): boolean;
  getRichValue(withEntities?: boolean, withCaret?: boolean): {
    value: string,
    entities: MessageEntity[],
    caretPos: number
  };
  groupSelectedRichMedia(layout: ChatInputRichMediaLayout): boolean;
  isEmpty(): boolean;
  isPlaceholderEmpty(): boolean;
  insertBlockMath(source: string): boolean;
  insertCodeBlock(): boolean;
  insertDetails(options?: ChatInputDetailsOptions): boolean;
  insertDivider(): boolean;
  insertRichButton(options: ChatInputRichButtonOptions): boolean;
  insertFooter(options?: ChatInputFooterOptions): boolean;
  insertInlineMath(source: string): boolean;
  insertMap(options: ChatInputMapOptions): boolean;
  insertOpaqueRichBlock(block: ChatInputOpaqueRichBlock): boolean;
  insertPullquote(options?: ChatInputPullquoteOptions): boolean;
  insertRichMedia(media: ChatInputRichMedia[], options?: ChatInputRichMediaOptions): boolean;
  insertTable(options?: ChatInputTableOptions): boolean;
  mergeTableCells(): boolean;
  moveBlockDown(): boolean;
  moveBlockUp(): boolean;
  redo(): boolean;
  replaceDocumentRange(
    from: number,
    to: number,
    text: string,
    entities?: MessageEntity[],
    options?: ChatInputReplaceOptions
  ): boolean;
  getDocumentText(from: number, to: number): string;
  /**
   * Where the text from `start` to `end` of `getDocumentText(from, to)` is drawn now: a range in each of the
   * field's text nodes it is in (what is not text, an emoji drawn as a picture, is left out).
   */
  getDocumentTextRanges(from: number, to: number, start: number, end: number): Range[];
  /**
   * `getDocumentTextRanges` for many parts of the same text: the text read once, each part's ranges by its offsets in it
   * (while the document is not changed).
   */
  getDocumentTextRangeReader(from: number, to: number): (start: number, end: number) => Range[];
  getCaretCoords(): {top: number, bottom: number} | undefined;
  replaceDocumentRangeWithRichMessage(from: number, to: number, message: RichMessage): boolean;
  replaceAllText(text: string, entities?: MessageEntity[]): boolean;
  /**
   * The last step of Undo, a paste, taken back, and text formatted by its entities in place of what it replaced, as a
   * paste of its lines goes in.
   */
  replaceLastPaste(id: number, text: string, entities?: MessageEntity[]): boolean;
  replaceAllRichMessage(message: RichMessage): boolean;
  replaceAllAsHistoryStep(text: {text: string, entities?: MessageEntity[]}, richMessage?: RichMessage): boolean;
  completeRichMediaUpload(uploadId: string, media: ChatInputRichMedia[]): boolean;
  removeRichMediaUpload(uploadId: string): boolean;
  cancelRichMediaUpload(uploadId: string): boolean;
  replaceRichMediaItem(position: number, activeIndex: number, media: ChatInputRichMedia): boolean;
  /**
   * Puts the caret where text from outside goes, in a field nobody has put one in yet: at the end (`afterBlock`: on
   * the line after a table, a photo, a map or a divider that ends the draft, as `focusAtEnd` puts it).
   */
  placeInsertionCaret(afterBlock?: boolean): void;
  replaceSelection(text: string, entities?: MessageEntity[], options?: ChatInputReplaceOptions): boolean;
  replaceTextRange(from: number, to: number, text: string, entities?: MessageEntity[]): boolean;
  requestLinkEditor(): boolean;
  resolveAutoCodeLanguages(): Promise<void>;
  restoreSelection(selection: ChatInputEditorSelection, focus?: boolean): void;
  separateHistory(): void;
  /** Runs `run`; the changes it makes are one step of Undo of their own, joined to nothing before or after them. */
  asSeparateHistoryStep<T>(run: () => T): T;
  /** Starts a step of Undo of its own, which the changes given it (`historyStep`) make up, however far apart. */
  beginHistoryStep(): ChatInputHistoryStep;
  /** Runs `run`; the changes it makes count as the person's typing for the input event they cause. */
  asUserInput<T>(run: () => T): T;
  setBodyText(): boolean;
  setContent(content: string | Node): void;
  setCodeBlockLanguage(language: string, element?: HTMLElement): boolean;
  setOrderedListItemType(type?: string): boolean;
  setOrderedListItemValue(value?: number): boolean;
  setOrderedListStart(start: number): boolean;
  setOrderedListType(type?: string): boolean;
  setBlockquoteCaption(caption: string): boolean;
  setDocument(document: JSONContent): boolean;
  setEditable(editable: boolean): void;
  isExpanded(): boolean;
  setExpanded(expanded: boolean): void;
  setInlineBotPlaceholder(placeholder?: string): void;
  setNoAutolink(noAutolink: boolean): void;
  setRichMessage(message: RichMessage): boolean;
  setTableTitle(title: string): boolean;
  splitTableCell(): boolean;
  toggleBulletList(): boolean;
  toggleCodeBlock(): boolean;
  toggleDetailsOpen(element?: HTMLElement): boolean;
  toggleHeading(level: InstantViewHeadingLevel): boolean;
  toggleOrderedList(): boolean;
  toggleOrderedListReversed(): boolean;
  toggleRichMediaLayout(): boolean;
  toggleTableBordered(): boolean;
  toggleTableHeaderRow(): boolean;
  toggleTableStriped(): boolean;
  toggleTaskList(): boolean;
  ungroupSelectedRichMedia(): boolean;
  updateRichMediaUpload(
    uploadId: string,
    items: ChatInputRichMediaUploadItem[]
  ): boolean;
  updateLinkRange(from: number, to: number, url: string): boolean;
  /**
   * Finds the photo or video at `activeIndex` of the media block at `position` again after other changes of the
   * document: where it is now, or undefined once it was deleted or changed itself.
   */
  trackRichMediaItem(position: number, activeIndex: number): () => ChatInputRichMediaItemPosition | undefined;
  updateSelectedMap(options: Partial<ChatInputMapOptions>): boolean;
  setTextWithEntities(text: string, entities?: MessageEntity[]): void;
  snapshot(): ChatInputEditorSnapshot;
  toggleBlockquoteCollapsed(element: HTMLElement): boolean;
  undo(): boolean;
}

export type CreateChatInputEditor = (
  input: HTMLElement,
  options?: ChatInputEditorOptions,
  snapshot?: ChatInputEditorSnapshot
) => ChatInputEditor;
