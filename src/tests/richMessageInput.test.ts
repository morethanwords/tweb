// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@/tests/mocks/chatInputEditorNodes';
import {createComponent, createRoot} from 'solid-js';
import {render} from 'solid-js/web';
import RichMessageInput, {type RichMessageInputController, type RichMessageInputOptions} from '@components/richMessageInput';
import createEditor from '@components/chat/inputEditor';
import makePhoto from '@/tests/mocks/photo';
import * as toast from '@components/toast';
import * as mediaSources from '@components/chat/editMessageMedia';
import {getChatInputEditor} from '@components/chat/inputEditor/registry';
import * as poster from '@helpers/createPoster';
import * as blur from '@helpers/blur';
import {makeMediaSize} from '@helpers/mediaSize';
import deferredPromise from '@helpers/cancellablePromise';
import type {ChatInputRichMedia} from '@components/chat/inputEditor/types';
import {setAppSettingsSilent} from '@stores/appSettings';
import {isSendShortcutLeft} from '@helpers/dom/isSendShortcutPressed';
import I18n from '@lib/langPack';
import {SolidJSHotReloadGuardContext} from '@lib/solidjs/hotReloadGuard';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';
import lang from '@/lang';
import pickKeys from '@helpers/object/pickKeys';

vi.mock('@components/chat/input', () => ({default: class {constructor() {throw new Error('A field must not construct ChatInput');}}}));
vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
const preparing = vi.hoisted(() => ({gate: undefined as Promise<void> | undefined}));
vi.mock('@components/chat/inputEditor/prepareRichMediaUpload', () => ({default: async(file: File) => {
  await preparing.gate;
  return {file};
}}));
const previewFailure = vi.hoisted(() => ({current: undefined as Error | undefined}));
vi.mock('@components/richMessageInput/mediaPreview', async(importOriginal) => {
  const original = await importOriginal<typeof import('@components/richMessageInput/mediaPreview')>();
  return {
    ...original,
    loadRichMediaPreview: (...args: Parameters<typeof original.loadRichMediaPreview>) => previewFailure.current ?
      Promise.reject(previewFailure.current) :
      original.loadRichMediaPreview(...args)
  };
});

const disposers: VoidFunction[] = [];
let previewId = 0;
beforeEach(() => {
  setAppSettingsSilent('sendShortcut', 'enter');
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:field-${++previewId}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => {
  previewFailure.current = undefined;
  preparing.gate = undefined;
  disposers.splice(0).forEach(dispose => dispose());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function mount(options: RichMessageInputOptions = {}) {
  let field!: RichMessageInputController;
  let destroy!: VoidFunction;
  createRoot(dispose => {
    destroy = dispose;
    disposers.push(dispose);
    const element = RichMessageInput({...options, ref: value => field = value});
    document.body.append(element);
  });
  return {field, destroy};
}

test('mounts the complete field, toolbars and submit callback without ChatInput', async() => {
  const onSubmit = vi.fn();
  const {field} = mount({onSubmit});
  expect(getChatInputEditor(field.input)).toBe(field.editor);
  expect(field.element.contains(field.toolbar.top)).toBe(true);
  expect(field.element.contains(field.toolbar.bottom)).toBe(true);
  field.setExpanded(true);
  expect(field.toolbar.bottom.getAttribute('aria-hidden')).toBe('false');
  field.editor.setTextWithEntities('Hello');
  field.input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
  expect(onSubmit).toHaveBeenCalledOnce();
  const before = field.editor.getDocument();
  field.toolbar.run(editor => editor.insertTable());
  await vi.waitFor(() => expect(field.toolbar.top.querySelector('button')?.disabled).toBe(false));
  field.toolbar.top.querySelector('button')!.click();
  expect(field.editor.getDocument()).toEqual(before);
});

test('two fields keep independent content, history and lifecycle', () => {
  const first = mount();
  const second = mount();
  first.field.editor.setTextWithEntities('First');
  second.field.editor.setTextWithEntities('Second');
  first.field.editor.replaceSelection(' changed');
  first.destroy();
  expect(getChatInputEditor(first.field.input)).toBeUndefined();
  expect(getChatInputEditor(second.field.input)).toBe(second.field.editor);
  expect(second.field.editor.getRichValue().value).toBe('Second');
  expect(second.field.editor.canUndo()).toBe(false);
  second.field.editor.replaceSelection('!');
  expect(second.field.editor.undo()).toBe(true);
  expect(second.field.editor.getRichValue().value).toBe('Second');
});

test.each(['enter', 'ctrlEnter'] as const)('leaves Enter to a modal popup over the field with %s sending', async(sendShortcut) => {
  setAppSettingsSilent('sendShortcut', sendShortcut);
  const {default: PopupElement} = await import('@components/popups/indexTsx');
  const onSubmit = vi.fn();
  const {field} = mount({onSubmit});
  field.editor.setTextWithEntities('Hello');
  const before = field.editor.getDocument();
  const popup = document.createElement('div');
  document.body.append(popup);
  const context = {element: popup, withoutOverlay: false, destroyed: false};
  PopupElement.POPUPS.push(context as unknown as typeof PopupElement.POPUPS[number]);
  try {
    for(const init of [{}, {ctrlKey: true}, {shiftKey: true}]) {
      const event = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true, ...init});
      field.input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(isSendShortcutLeft(event)).toBe(true);
    }
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field.editor.getDocument()).toEqual(before);

    context.destroyed = true;
    field.input.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', bubbles: true, cancelable: true, ctrlKey: sendShortcut === 'ctrlEnter'
    }));
    expect(onSubmit).toHaveBeenCalledOnce();
  } finally {
    PopupElement.POPUPS.splice(PopupElement.POPUPS.indexOf(context as unknown as typeof PopupElement.POPUPS[number]), 1);
  }
});

test('engine reload preserves the mounted field, selection and toolbar commands', async() => {
  const {field} = mount();
  field.editor.setTextWithEntities('Original');
  field.editor.restoreSelection({from: 2, to: 5}, false);
  const before = field.editor.getDocument();
  const oldEditor = field.editor;
  const oldInput = field.input;
  field.reloadEditor(createEditor);
  await vi.waitFor(() => expect(field.editor).not.toBe(oldEditor));
  expect(field.input).toBe(oldInput);
  expect(field.editor.getDocument()).toEqual(before);
  expect(field.editor.getSelectedText()).toBe('rig');
  expect(field.toolbar.run(editor => editor.applyMarkup({type: 'bold'}))).toBe(true);
  expect(field.editor.getMarkupState('bold').fully).toBe(true);
});

const prepareRow = vi.fn(async() => ({document: {_: 'document', id: 'local', file_name: 'audio.mp3', attributes: []} as any}));

test.each(['context', 'destroy'] as const)('pending media authorization cannot enter a different %s', async(interruption) => {
  let current = true;
  const allowed = deferredPromise<boolean>();
  const upload = vi.fn();
  const {field, destroy} = mount({
    captureContext: () => () => current,
    media: {capture: () => ({isCurrent: () => true, authorize: () => allowed, prepare: prepareRow, upload, cancel: vi.fn()})}
  });
  field.setExpanded(true);
  const operation = field.insertMedia([new File(['audio'], 'audio.mp3', {type: 'audio/mpeg'})], field.editor.captureSelection());
  if(interruption === 'context') current = false;
  else destroy();
  allowed.resolve(true);
  expect(await operation).toBe(false);
  expect(upload).not.toHaveBeenCalled();
  expect(field.media.pendingTasks).toBe(0);
});

function mockPhotoPreview() {
  vi.spyOn(mediaSources, 'createImageSource').mockImplementation(async() => (
    Object.defineProperties(new Image(), {naturalWidth: {value: 160}, naturalHeight: {value: 120}})
  ));
  vi.spyOn(poster, 'createPosterFromMedia').mockResolvedValue({blob: new Blob(), size: makeMediaSize(160, 120)});
  const canvas = document.createElement('canvas');
  canvas.toDataURL = () => 'data:image/jpeg;base64,';
  vi.spyOn(blur, 'default').mockReturnValue({canvas, promise: Promise.resolve()});
}

test('a GIF previews as an image and joins a photo as a video block', async() => {
  vi.spyOn(mediaSources, 'createVideoSource').mockRejectedValue(new Error('Unsupported video'));
  mockPhotoPreview();
  const upload = () => deferredPromise<ChatInputRichMedia>();
  const {field} = mount({media: {capture: () => ({isCurrent: () => true, authorize: async() => true, prepare: prepareRow, upload, cancel: vi.fn()})}});
  field.setExpanded(true);
  expect(await field.insertMedia([
    new File(['photo'], 'photo.jpg', {type: 'image/jpeg'}),
    new File(['gif'], 'loop.gif', {type: 'image/gif'})
  ], field.editor.captureSelection())).toBe(true);
  const items = field.input.querySelectorAll('.chat-input-rich-media-item');
  expect([...items].map(item => item.getAttribute('data-media-type'))).toEqual(['pageBlockPhoto', 'pageBlockVideo']);
  expect(items[1].querySelector('img.media-photo')).toBeTruthy();
});

test('adding a photo and a file to a collage keeps the photo and warns about the file', async() => {
  const notify = vi.spyOn(toast, 'toastNew').mockImplementation(() => {});
  mockPhotoPreview();
  const upload = vi.fn(() => deferredPromise<ChatInputRichMedia>());
  const {field} = mount({media: {capture: () => ({isCurrent: () => true, authorize: async() => true, prepare: prepareRow, upload, cancel: vi.fn()})}});
  field.setExpanded(true);
  const photo = new File(['photo'], 'photo.jpg', {type: 'image/jpeg'});
  field.editor.insertRichMedia([{type: 'photo', photo: makePhoto(1), previewUrl: 'blob:first'}]);
  expect(await field.insertMedia(
    [photo, new File(['file'], 'notes.pdf', {type: 'application/pdf'})],
    field.editor.captureSelection(),
    {action: 'add', activeIndex: 0, from: 0, to: 2}
  )).toBe(true);
  expect(notify).toHaveBeenCalledExactlyOnceWith({langPackKey: 'RichMessage.Error.MediaInvalidFile'});
  await vi.waitFor(() => expect(upload).toHaveBeenCalledExactlyOnceWith({file: photo}, expect.any(String), false));
});

test('a file cannot replace a photo in a collage', async() => {
  const notify = vi.spyOn(toast, 'toastNew').mockImplementation(() => {});
  const upload = vi.fn();
  const {field} = mount({media: {capture: () => ({isCurrent: () => true, authorize: async() => true, prepare: prepareRow, upload, cancel: vi.fn()})}});
  field.setExpanded(true);
  field.editor.insertRichMedia([1, 2].map(id => ({
    type: 'photo',
    photo: makePhoto(id),
    previewUrl: 'blob:photo-' + id
  })));
  const before = field.editor.getDocument();
  expect(await field.insertMedia(
    [new File(['file'], 'notes.pdf', {type: 'application/pdf'})],
    field.editor.captureSelection(),
    {action: 'replace', activeIndex: 0, from: 0, to: 2}
  )).toBe(false);
  expect(field.editor.getDocument()).toEqual(before);
  expect(upload).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalledExactlyOnceWith({langPackKey: 'RichMessage.Error.MediaInvalidFile'});
});

test('an insertion given up for a broken preview cancels a row prepared after it', async() => {
  previewFailure.current = new Error('corrupt');
  const prepared = deferredPromise<{document: any}>();
  const prepare = vi.fn(() => prepared);
  const cancel = vi.fn();
  const {field} = mount({media: {capture: () => ({isCurrent: () => true, authorize: async() => true, prepare, upload: vi.fn(), cancel})}});
  field.setExpanded(true);
  const operation = field.insertMedia([
    new File(['audio'], 'audio.mp3', {type: 'audio/mpeg'}),
    new File(['video'], 'video.mp4', {type: 'video/mp4'})
  ], field.editor.captureSelection());
  await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
  prepared.resolve({document: {_: 'document', id: 'local'}});
  expect(await operation).toBe(false);
  expect(cancel).toHaveBeenCalledOnce();
  expect(field.media.pendingTasks).toBe(0);
});

test('a row prepared again for a retry is let go when the composer is cleared meanwhile', async() => {
  let prepared = 0;
  const prepare = vi.fn(async(_details: unknown, _fileName: string) => ({document: {_: 'document', id: `local-${++prepared}`} as any}));
  const upload = vi.fn().mockRejectedValueOnce(new Error('network')).mockReturnValue(new Promise(() => {}));
  const cancel = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const {field} = mount({media: {capture: () => ({isCurrent: () => true, authorize: async() => true, prepare, upload, cancel})}});
  field.setExpanded(true);
  expect(await field.insertMedia([new File(['audio'], 'audio.mp3', {type: 'audio/mpeg'})], field.editor.captureSelection())).toBe(true);
  await vi.waitFor(() => expect(console.error).toHaveBeenCalledWith('rich message media upload error', expect.anything()));
  const uploadId = field.editor.getDocument().content?.find((node) => node.attrs?.uploadId)?.attrs?.uploadId;

  let release!: VoidFunction;
  preparing.gate = new Promise<void>((resolve) => release = resolve);
  field.media.handleAction('retry', uploadId);
  field.media.clear();
  expect(cancel).not.toHaveBeenCalled();
  release();
  await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledWith(prepare.mock.calls[1][1]));
  expect(field.media.pendingTasks).toBe(0);
});

test('pending upload completes into the new engine after reload and disposal cancels remaining work', async() => {
  const pending = deferredPromise<ChatInputRichMedia>();
  const upload = vi.fn((): Promise<ChatInputRichMedia> => pending);
  const cancel = vi.fn();
  const {field, destroy} = mount({media: {capture: () => ({isCurrent: () => true, authorize: async() => true, prepare: prepareRow, upload, cancel})}});
  field.setExpanded(true);
  expect(await field.insertMedia([new File(['audio'], 'audio.mp3', {type: 'audio/mpeg'})], field.editor.captureSelection())).toBe(true);
  await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce());
  const oldEditor = field.editor;
  field.reloadEditor(createEditor);
  await vi.waitFor(() => expect(field.editor).not.toBe(oldEditor));
  pending.resolve({type: 'audio', document: {_: 'document', id: '1'} as any});
  await vi.waitFor(() => expect(field.media.pendingTasks).toBe(0));
  expect(field.editor.getRichMessage().input.blocks[0]._).toBe('pageBlockAudio');
  upload.mockReturnValue(new Promise(() => {}));
  expect(await field.insertMedia([new File(['next'], 'next.mp3', {type: 'audio/mpeg'})], field.editor.captureSelection())).toBe(true);
  await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
  destroy();
  expect(cancel).toHaveBeenCalledOnce();
  expect(field.media.pendingTasks).toBe(0);
});

test('toolbar buttons, AI corner button, and expand/collapse toggle update aria-label and title on live language switch', async() => {
  const EN = pickKeys(lang, [
    'Chat.Input.ExpandEditor',
    'Chat.Input.CollapseEditor',
    'KeyboardShortcuts.Action.Undo',
    'KeyboardShortcuts.Action.Redo',
    'Chat.Input.Editor.Toolbar.AI',
    'Chat.Input.Editor.Toolbar.More',
    'Chat.Input.Editor.Toolbar.Lists',
    'Chat.Input.Editor.Toolbar.Table',
    'Chat.Input.Editor.Toolbar.Link',
    'Chat.Input.Editor.Toolbar.Code',
    'Chat.Input.Editor.Toolbar.Math'
  ]);
  const KY = {
    'Chat.Input.ExpandEditor': 'Кеңейтүү',
    'Chat.Input.CollapseEditor': 'Жыйыштыруу',
    'KeyboardShortcuts.Action.Undo': 'Артка кайтаруу',
    'KeyboardShortcuts.Action.Redo': 'Кайталоо',
    'Chat.Input.Editor.Toolbar.AI': 'ЖИ',
    'Chat.Input.Editor.Toolbar.More': 'Дагы',
    'Chat.Input.Editor.Toolbar.Lists': 'Тизмелер',
    'Chat.Input.Editor.Toolbar.Table': 'Таблица',
    'Chat.Input.Editor.Toolbar.Link': 'Шилтеме',
    'Chat.Input.Editor.Toolbar.Code': 'Код',
    'Chat.Input.Editor.Toolbar.Math': 'Формула'
  } satisfies Record<keyof typeof EN, string>;
  const AR = {
    'Chat.Input.ExpandEditor': 'توسيع',
    'Chat.Input.CollapseEditor': 'طي',
    'KeyboardShortcuts.Action.Undo': 'تراجع',
    'KeyboardShortcuts.Action.Redo': 'إعادة',
    'Chat.Input.Editor.Toolbar.AI': 'الذكاء الاصطناعي',
    'Chat.Input.Editor.Toolbar.More': 'المزيد',
    'Chat.Input.Editor.Toolbar.Lists': 'القوائم',
    'Chat.Input.Editor.Toolbar.Table': 'جدول',
    'Chat.Input.Editor.Toolbar.Link': 'رابط',
    'Chat.Input.Editor.Toolbar.Code': 'كود',
    'Chat.Input.Editor.Toolbar.Math': 'معادلة'
  } satisfies Record<keyof typeof EN, string>;

  await applyCachedLangPack('en', EN);
  try {
    let field!: RichMessageInputController;
    const host = document.createElement('div');
    document.body.append(host);
    disposers.push(render(() => createComponent(SolidJSHotReloadGuardContext.Provider, {
      value: {rootScope: {}, toastNew: vi.fn(), HotReloadGuard: undefined} as any,
      get children() {
        return RichMessageInput({
          ai: {capture: () => ({peerId: 42 as PeerId, isCurrent: () => true, clear: vi.fn()})},
          ref: (value) => field = value
        });
      }
    }), host));
    expect(field.element.isConnected).toBe(true);

    const expandButton = field.toolbar.top.querySelector<HTMLButtonElement>('.toggle-message-input-size')!;
    const historyButtons = Array.from(field.toolbar.history.querySelectorAll<HTMLButtonElement>('button'));
    const bottomButtons = Array.from(field.toolbar.bottom.querySelectorAll<HTMLButtonElement>('button'));
    const aiCornerButton = field.row.querySelector<HTMLButtonElement>('.chat-input-ai-editor-button')!;

    const toolbarKeys: (keyof typeof EN)[] = [
      'KeyboardShortcuts.Action.Undo',
      'KeyboardShortcuts.Action.Redo',
      'Chat.Input.Editor.Toolbar.AI',
      'Chat.Input.Editor.Toolbar.More',
      'Chat.Input.Editor.Toolbar.Lists',
      'Chat.Input.Editor.Toolbar.Table',
      'Chat.Input.Editor.Toolbar.Link',
      'Chat.Input.Editor.Toolbar.Code',
      'Chat.Input.Editor.Toolbar.Math'
    ];
    const allToolbarButtons = [...historyButtons, ...bottomButtons];
    expect(allToolbarButtons).toHaveLength(toolbarKeys.length);

    const expectLabels = (pack: Record<keyof typeof EN, string>, expanded: boolean) => {
      const expandKey = expanded ? 'Chat.Input.CollapseEditor' : 'Chat.Input.ExpandEditor';
      expect(expandButton.getAttribute('aria-label')).toBe(pack[expandKey]);
      expect(expandButton.title).toBe(pack[expandKey]);
      expect(aiCornerButton.getAttribute('aria-label')).toBe(pack['Chat.Input.Editor.Toolbar.AI']);
      allToolbarButtons.forEach((button, index) => {
        const expected = pack[toolbarKeys[index]];
        expect(button.getAttribute('aria-label')).toBe(expected);
        expect(button.title).toBe(expected);
      });
    };

    expectLabels(EN, false);

    await applyCachedLangPack('ky', KY);
    expectLabels(KY, false);

    field.setExpanded(true);
    expectLabels(KY, true);

    await applyCachedLangPack('ar', AR, {rtl: true});
    expectLabels(AR, true);

    field.setExpanded(false);
    expectLabels(AR, false);
  } finally {
    I18n.forceRTL(undefined);
    I18n.applyDirection('en');
  }
});
