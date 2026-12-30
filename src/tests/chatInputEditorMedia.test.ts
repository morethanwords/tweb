// @vitest-environment ./src/tests/domEnv.ts
import {emptyCaption, slideAt} from '@/tests/helpers/chatInputEditorFixtures';
import {useChatInputEditorHarness, TiptapEditorInternals} from '@/tests/helpers/chatInputEditorHarness';
import {applyCachedLangPack, applyLocalLangPack} from '@/tests/helpers/localLangPack';
import makePhoto from '@/tests/mocks/photo';
import type {JSONContent} from '@tiptap/core';
import {closeHistory} from '@tiptap/pm/history';
import {AllSelection, NodeSelection, TextSelection} from '@tiptap/pm/state';
import {getIconContent} from '@components/icon';
import {createRichMediaPreviewUrl, setRichMediaPreviewPoster, setRichMediaPreviewSource} from '@components/chat/inputEditor/mediaPreviewUrl';
import {INSTANT_VIEW_MEDIA_MAX_HEIGHT, instantViewStyles} from '@components/instantViewFormatting';
import slideshowStyles from '@components/slideshow.module.scss';
import type {Document, PageBlock, Photo} from '@layer';
import I18n from '@lib/langPack';
import {MESSAGES_ALBUM_MAX_SIZE} from '@appManagers/constants';

function sizedPhoto(id: number, width: number, height: number): Photo.photo {
  return {
    ...makePhoto(id),
    sizes: [{
      _: 'photoSize',
      h: height,
      size: width * height,
      type: 'x',
      w: width
    }]
  };
}

function makeVideo(id: number, extra: Partial<Document.document> = {}): Document.document {
  return {
    _: 'document',
    id: String(id),
    access_hash: String(id + 100),
    file_reference: new Uint8Array([id]),
    mime_type: 'video/mp4',
    attributes: [],
    ...extra
  } as Document.document;
}

function makeAudio(id: number, attributes: Document.document['attributes'] = []): Document.document {
  return {
    _: 'document',
    id: String(id),
    access_hash: String(id + 100),
    file_reference: new Uint8Array([id]),
    mime_type: 'audio/mpeg',
    attributes
  } as Document.document;
}

describe('Tiptap chat input editor: Media', () => {
  const {
    mountEditor,
    expectSingleTerminalParagraph,
    logicalContent,
    openRichMediaMenu,
    richMediaMenuItem
  } = useChatInputEditorHarness();

  test('inserts uploaded rich media with spoiler, formatted caption, and a trailing paragraph', () => {
    const {editor, input} = mountEditor();
    const photo = makePhoto(101);

    expect(editor.insertRichMedia([{
      type: 'photo',
      photo,
      previewUrl: 'blob:rich-photo',
      spoiler: true
    }], {
      caption: 'Caption',
      captionEntities: [{_: 'messageEntityBold', offset: 0, length: 7}]
    })).toBe(true);

    const media = input.querySelector<HTMLElement>('.chat-input-rich-media');
    expect(media?.hasAttribute('data-spoiler')).toBe(true);
    expect(media?.querySelector('img')?.getAttribute('src')).toBe('blob:rich-photo');
    const caption = media?.querySelector<HTMLElement>('.chat-input-rich-media-caption');
    const captionText = caption?.querySelector<HTMLElement>('.chat-input-context-placeholder');
    expect(caption?.classList.contains(instantViewStyles.Padding)).toBe(true);
    expect(caption?.classList.contains('secondary')).toBe(false);
    expect(captionText?.classList.contains(instantViewStyles.CaptionText)).toBe(true);
    expect(captionText?.querySelector('strong')).not.toBeNull();
    expect(captionText?.textContent).toBe('Caption');
    const moreButton = media?.querySelector<HTMLElement>(
      '.chat-input-rich-media-more.btn-icon'
    );
    expect(moreButton).not.toBeNull();
    expect(moreButton?.dataset.floatingDirection).toBe('bottom-end');
    expect(Array.from(
      media?.querySelectorAll<HTMLElement>(
        '.chat-input-rich-media-tooltip .btn-icon .tgico'
      ) || []
    ).map((icon) => icon.textContent)).toEqual(([
      'replace_circles',
      'image_add'
    ] as const).map(getIconContent));
    expect(media?.querySelectorAll('.chat-input-rich-media-control')).toHaveLength(0);
    const documentContent = editor.getDocument().content;
    expect(documentContent?.[documentContent.length - 1]?.type).toBe('richMedia');
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(tiptap.state.doc.lastChild?.type.name).toBe('paragraph');
    expectSingleTerminalParagraph(input, tiptap);

    const rich = editor.getRichMessage();
    expect(rich.input.blocks).toMatchObject([{
      _: 'pageBlockPhoto',
      pFlags: {spoiler: true},
      photo_id: photo.id,
      caption: {
        text: {
          _: 'textBold',
          text: {_: 'textPlain', text: 'Caption'}
        }
      }
    }]);
    expect(rich.input.photos?.[0]).toMatchObject({
      _: 'inputPhoto',
      id: photo.id
    });
    expect(rich.output.photos).toEqual([photo]);
  });

  test('inserts audio as a standalone rich-media block and keeps its document resource', () => {
    const {editor, input} = mountEditor();
    const audio = makeAudio(151, [{
      _: 'documentAttributeAudio',
      pFlags: {},
      duration: 42,
      title: 'Track',
      performer: 'Artist'
    }]);

    expect(editor.insertRichMedia([{
      type: 'audio',
      document: audio,
      spoiler: true
    }], {
      caption: 'Listen',
      captionEntities: [{_: 'messageEntityItalic', offset: 0, length: 6}]
    })).toBe(true);

    const rich = editor.getRichMessage();
    expect(rich.input.blocks).toMatchObject([{
      _: 'pageBlockAudio',
      audio_id: audio.id,
      caption: {
        text: {
          _: 'textItalic',
          text: {_: 'textPlain', text: 'Listen'}
        }
      }
    }]);
    expect(rich.input.documents?.[0]).toMatchObject({
      _: 'inputDocument',
      id: audio.id
    });
    expect(rich.output.documents).toEqual([audio]);
    const tooltip = input.querySelector<HTMLElement>('.chat-input-rich-media-tooltip');
    expect(tooltip?.hidden).toBe(true);
    expect(Array.from(
      tooltip?.querySelectorAll<HTMLButtonElement>('.btn-icon') || []
    ).every((button) => button.disabled)).toBe(true);
  });

  test('shows the uploaded video duration without waiting for media playback metadata', () => {
    const {editor, input} = mountEditor();
    const video = makeVideo(152, {
      size: 1024,
      type: 'video',
      attributes: [{
        _: 'documentAttributeVideo',
        pFlags: {},
        duration: 65,
        w: 640,
        h: 360
      }]
    });

    expect(editor.insertRichMedia([{
      type: 'video',
      document: video,
      previewUrl: 'blob:rich-video'
    }])).toBe(true);

    expect(input.querySelector('.chat-input-rich-media-item .video-time')?.textContent)
    .toBe('1:05');
  });

  test('an uploaded GIF keeps its aspect ratio and opens the video for editing', async() => {
    const {editor, input} = mountEditor();
    const preview = createRichMediaPreviewUrl(new Blob(['gif'], {type: 'image/gif'}));
    const video = makeVideo(153, {type: 'gif', w: 160, h: 120, size: 1024});
    setRichMediaPreviewSource(preview.url, new Image());
    setRichMediaPreviewPoster(preview.url, new Image(), 'blob:poster');
    editor.insertRichMedia([{type: 'video', document: video, previewUrl: preview.url}]);
    preview.release();

    const item = input.querySelector<HTMLElement>('.chat-input-rich-media-item')!;
    expect(Number(item.style.getPropertyValue('--aspect-ratio'))).toBeCloseTo(160 / 120);
    const requested = vi.fn();
    input.addEventListener('chat-input-rich-media-action', requested);
    const menu = await openRichMediaMenu(input);
    richMediaMenuItem(menu, I18n.format('Chat.Input.Editor.Media.Edit', true))!.click();
    expect(requested.mock.calls[0][0].detail).toMatchObject({action: 'edit', media: video, previewUrl: undefined});
  });

  test('keeps audio separate from a grouped visual set and captions the first output block', () => {
    const {editor} = mountEditor();
    const audio = makeAudio(161);
    const firstPhoto = makePhoto(162);
    const secondPhoto = makePhoto(163);

    expect(editor.insertRichMedia([
      {type: 'audio', document: audio},
      {type: 'photo', photo: firstPhoto},
      {type: 'photo', photo: secondPhoto}
    ], {
      caption: 'Album caption',
      grouped: true
    })).toBe(true);

    const rich = editor.getRichMessage();
    expect(rich.input.blocks.map((block) => block._)).toEqual([
      'pageBlockAudio',
      'pageBlockCollage'
    ]);
    expect((rich.input.blocks[0] as PageBlock.pageBlockAudio).caption.text).toEqual({
      _: 'textPlain',
      text: 'Album caption'
    });
    expect((rich.input.blocks[1] as PageBlock.pageBlockCollage).caption.text).toEqual({
      _: 'textEmpty'
    });
    expect((rich.input.blocks[1] as PageBlock.pageBlockCollage).items.map((block) => block._))
    .toEqual(['pageBlockPhoto', 'pageBlockPhoto']);
    expect(rich.output.documents).toEqual([audio]);
    expect(rich.output.photos).toEqual([firstPhoto, secondPhoto]);
  });

  test('uses audio as a boundary between visual collage runs', () => {
    const {editor} = mountEditor();
    const audio = makeAudio(303);

    expect(editor.insertRichMedia([
      {type: 'photo', photo: makePhoto(301)},
      {type: 'audio', document: audio},
      {type: 'photo', photo: makePhoto(302)}
    ], {grouped: true})).toBe(true);

    expect(editor.getRichMessage().input.blocks.map((block) => block._)).toEqual([
      'pageBlockPhoto',
      'pageBlockAudio',
      'pageBlockPhoto'
    ]);
  });

  test('splits an oversized visual collage and keeps its caption on the last fragment', () => {
    const {editor} = mountEditor();
    const photos = Array.from({length: MESSAGES_ALBUM_MAX_SIZE * 2 + 1}, (_, index) => (
      makePhoto(600 + index)
    ));

    expect(editor.insertRichMedia(photos.map((photo) => ({type: 'photo', photo})), {
      caption: 'Last fragment caption',
      grouped: true
    })).toBe(true);

    const rich = editor.getRichMessage();
    expect(rich.input.blocks.map((block) => block._)).toEqual([
      'pageBlockCollage',
      'pageBlockCollage',
      'pageBlockPhoto'
    ]);
    expect((rich.input.blocks[0] as PageBlock.pageBlockCollage).items)
    .toHaveLength(MESSAGES_ALBUM_MAX_SIZE);
    expect((rich.input.blocks[1] as PageBlock.pageBlockCollage).items)
    .toHaveLength(MESSAGES_ALBUM_MAX_SIZE);
    expect((rich.input.blocks[0] as PageBlock.pageBlockCollage).caption.text)
    .toEqual({_: 'textEmpty'});
    expect((rich.input.blocks[1] as PageBlock.pageBlockCollage).caption.text)
    .toEqual({_: 'textEmpty'});
    expect((rich.input.blocks[2] as PageBlock.pageBlockPhoto).caption.text)
    .toEqual({_: 'textPlain', text: 'Last fragment caption'});
    expect(rich.output.photos).toEqual(photos);
  });

  test('enforces the collage limit across pending, Add Media and manual grouping paths', () => {
    const pending = mountEditor().editor;
    const pendingItems = Array.from({length: MESSAGES_ALBUM_MAX_SIZE + 1}, (_, index) => ({
      id: `pending-${index}`,
      progress: 0,
      state: 'preparing' as const,
      type: 'photo' as const
    }));
    expect(pending.beginRichMediaUpload({
      grouped: true,
      id: 'oversized-pending-collage',
      items: pendingItems,
      previewUrls: pendingItems.map(() => ''),
      selection: pending.captureSelection()
    })).toBe(false);

    const {editor} = mountEditor();
    const photos = Array.from({length: MESSAGES_ALBUM_MAX_SIZE + 1}, (_, index) => (
      makePhoto(800 + index)
    ));
    expect(editor.insertRichMedia(photos.slice(0, MESSAGES_ALBUM_MAX_SIZE).map((item) => ({
      type: 'photo',
      photo: item
    })), {grouped: true})).toBe(true);
    const lastPhoto = photos[photos.length - 1];
    expect(editor.addRichMediaItems(0, 0, [{type: 'photo', photo: lastPhoto}]))
    .toBe(false);
    expect(editor.beginRichMediaUpload({
      action: 'add',
      activeIndex: 0,
      id: 'oversized-add-collage',
      items: [{id: 'oversized-add-item', progress: 0, state: 'preparing', type: 'photo'}],
      previewUrls: [''],
      selection: {from: 0, to: editor.getDocument().content![0].content?.length || 0, type: 'node'}
    })).toBe(false);

    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(tiptap.state.tr.setSelection(NodeSelection.create(tiptap.state.doc, 0)));
    expect(editor.toggleRichMediaLayout()).toBe(true);
    expect(editor.addRichMediaItems(0, 0, [{type: 'photo', photo: lastPhoto}]))
    .toBe(true);
    expect((editor.getRichMessage().input.blocks[0] as PageBlock.pageBlockSlideshow).items)
    .toHaveLength(MESSAGES_ALBUM_MAX_SIZE + 1);

    const manual = mountEditor().editor;
    expect(manual.setRichMessage({
      _: 'richMessage',
      pFlags: {},
      blocks: photos.map((item) => ({
        _: 'pageBlockPhoto',
        pFlags: {},
        photo_id: item.id,
        caption: emptyCaption
      })),
      photos,
      documents: []
    })).toBe(true);
    const manualTiptap = (manual as TiptapEditorInternals).editor;
    manualTiptap.view.dispatch(
      manualTiptap.state.tr.setSelection(new AllSelection(manualTiptap.state.doc))
    );
    expect(manual.groupSelectedRichMedia('collage')).toBe(false);
    expect(manual.groupSelectedRichMedia('slideshow')).toBe(true);
  });

  test('renders a local photo preview in an aspect-ratio media viewport', () => {
    const {editor, input} = mountEditor();
    const previewUrl = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    const photo = sizedPhoto(199, 600, 400);

    expect(editor.insertRichMedia([{
      type: 'photo',
      photo,
      previewUrl
    }])).toBe(true);

    const item = input.querySelector<HTMLElement>(
      `.chat-input-rich-media-item.${instantViewStyles.Media}`
    );
    const image = item?.querySelector<HTMLImageElement>('img.media-photo');
    expect(item).not.toBeNull();
    expect(item?.style.getPropertyValue('--aspect-ratio')).toBe('1.5');
    expect(image?.getAttribute('src')).toBe(previewUrl);
    expect(item?.classList.contains('media-container-fitted')).toBe(true);
    expect(item?.querySelector('.media-container-aspecter img.media-photo'))
    .not.toBeNull();
    expect(item?.querySelector('.chat-input-rich-media-side-fill')).not.toBeNull();
  });

  test('keeps slideshow height based on its tallest item instead of the active slide', () => {
    const {editor, input} = mountEditor();
    expect(editor.insertRichMedia([
      {type: 'photo', photo: sizedPhoto(204, 1600, 400), previewUrl: 'blob:slideshow-wide'},
      {type: 'photo', photo: sizedPhoto(205, 800, 1200), previewUrl: 'blob:slideshow-tall'}
    ], {grouped: true})).toBe(true);

    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(tiptap.state.tr.setSelection(
      NodeSelection.create(tiptap.state.doc, 0)
    ));
    expect(editor.toggleRichMediaLayout()).toBe(true);

    const slideshow = input.querySelector<HTMLElement>(`.${slideshowStyles.Slideshow}`)!;
    const aspectRatio = () => Number(
      slideshow.style.getPropertyValue('--slideshow-aspect-ratio')
    );
    expect(aspectRatio()).toBeCloseTo(800 / 1200);
    expect(slideshow.style.getPropertyValue('--slideshow-max-height')).toBe('');
    expect(INSTANT_VIEW_MEDIA_MAX_HEIGHT).toBe(360);
    const dots = slideshow.querySelectorAll<HTMLButtonElement>(`button.${slideshowStyles.Dot}`);
    expect(dots).toHaveLength(2);
    dots[1].click();
    expect(aspectRatio()).toBeCloseTo(800 / 1200);
  });

  test('preserves formatted media credit and switches grouped layout from its More menu', async() => {
    const {editor, input} = mountEditor();
    const firstPhoto = makePhoto(201);
    const secondPhoto = makePhoto(202);
    const credit = {
      _: 'textItalic' as const,
      text: {
        _: 'textBold' as const,
        text: {_: 'textPlain' as const, text: 'Photographer'}
      }
    };
    const block: PageBlock.pageBlockSlideshow = {
      _: 'pageBlockSlideshow',
      items: [{
        _: 'pageBlockPhoto',
        pFlags: {},
        photo_id: firstPhoto.id,
        caption: emptyCaption
      }, {
        _: 'pageBlockPhoto',
        pFlags: {},
        photo_id: secondPhoto.id,
        caption: emptyCaption
      }],
      caption: {
        _: 'pageCaption',
        text: {_: 'textBold', text: {_: 'textPlain', text: 'Caption'}},
        credit
      }
    };

    expect(editor.setRichMessage({
      _: 'richMessage',
      pFlags: {},
      blocks: [block],
      photos: [firstPhoto, secondPhoto],
      documents: []
    })).toBe(true);
    expect(editor.getDocument().content?.[0].attrs?.captionCredit).toEqual(credit);
    expect(input.querySelectorAll('.chat-input-rich-media-more.btn-icon')).toHaveLength(2);
    expect(input.querySelectorAll('.chat-input-rich-media-control')).toHaveLength(0);
    expect(input.querySelector(`.${slideshowStyles.Slideshow}.${instantViewStyles.Slideshow}`))
    .not.toBeNull();
    const captionCredit = input.querySelector<HTMLElement>(
      `.${instantViewStyles.CaptionCredit}`
    );
    expect(captionCredit?.textContent).toBe('Photographer');
    expect(captionCredit?.querySelector('em strong, strong em')).not.toBeNull();

    let menu = await openRichMediaMenu(input);
    const showCollageLabel = I18n.format(
      'Chat.Input.Editor.Toolbar.ShowAsCollage',
      true
    );
    const showCollage = richMediaMenuItem(menu, showCollageLabel);
    expect(showCollage).not.toBeUndefined();
    expect(richMediaMenuItem(
      menu,
      I18n.format('Chat.Input.Editor.Media.Ungroup', true)
    )).toBeUndefined();
    expect(richMediaMenuItem(
      menu,
      I18n.format('Chat.Input.Editor.Toolbar.ShowAsSlideshow', true)
    )).toBeUndefined();
    showCollage!.click();
    let convertedBlock = editor.getRichMessage().input.blocks[0] as
      PageBlock.pageBlockCollage | PageBlock.pageBlockSlideshow;
    expect(convertedBlock._).toBe('pageBlockCollage');
    expect(convertedBlock.caption.credit).toEqual(credit);
    const collage = input.querySelector<HTMLElement>(
      `.chat-input-rich-media-canvas.${instantViewStyles.Collage}.${instantViewStyles.Media}`
    );
    expect(collage).not.toBeNull();
    expect(collage?.querySelectorAll(`.${instantViewStyles.CollageItem}`)).toHaveLength(2);

    menu = await openRichMediaMenu(input);
    const showSlideshow = richMediaMenuItem(
      menu,
      I18n.format('Chat.Input.Editor.Toolbar.ShowAsSlideshow', true)
    );
    expect(showSlideshow).not.toBeUndefined();
    expect(richMediaMenuItem(
      menu,
      I18n.format('Chat.Input.Editor.Media.Ungroup', true)
    )).toBeUndefined();
    expect(richMediaMenuItem(menu, showCollageLabel)).toBeUndefined();
    showSlideshow!.click();
    convertedBlock = editor.getRichMessage().input.blocks[0] as PageBlock.pageBlockSlideshow;
    expect(convertedBlock._).toBe('pageBlockSlideshow');
    expect(convertedBlock.caption.credit).toEqual(credit);
  });

  test('binds each grouped-media More menu to its own item', async() => {
    const {editor, input} = mountEditor();
    expect(editor.insertRichMedia([
      {type: 'photo', photo: makePhoto(211), previewUrl: 'blob:first'},
      {type: 'photo', photo: makePhoto(212), previewUrl: 'blob:second'}
    ], {grouped: true})).toBe(true);
    expect(input.querySelectorAll('.chat-input-rich-media-more')).toHaveLength(2);

    const requested = vi.fn();
    input.addEventListener('chat-input-rich-media-action', requested);
    const menu = await openRichMediaMenu(input, 1);
    richMediaMenuItem(
      menu,
      I18n.format('Chat.Input.Editor.Media.Add', true)
    )?.click();

    expect(requested).toHaveBeenCalledOnce();
    expect((requested.mock.calls[0][0] as CustomEvent).detail).toMatchObject({
      action: 'add',
      activeIndex: 1
    });
  });

  test('routes Edit Media to the selected visual item', async() => {
    const {editor, input} = mountEditor();
    const first = makePhoto(215);
    const second = makePhoto(216);
    expect(editor.insertRichMedia([
      {type: 'photo', photo: first, previewUrl: 'blob:edit-first'},
      {type: 'photo', photo: second, previewUrl: 'blob:edit-second'}
    ], {grouped: true})).toBe(true);

    const requested = vi.fn();
    input.addEventListener('chat-input-rich-media-action', requested);
    const menu = await openRichMediaMenu(input, 1);
    richMediaMenuItem(
      menu,
      I18n.format('Chat.Input.Editor.Media.Edit', true)
    )?.click();

    expect(requested).toHaveBeenCalledOnce();
    const detail = (requested.mock.calls[0][0] as CustomEvent).detail;
    expect(detail).toMatchObject({
      action: 'edit',
      activeIndex: 1,
      grouped: true,
      media: second,
      previewUrl: 'blob:edit-second'
    });
    expect(detail.sourceElement).toBeInstanceOf(HTMLImageElement);
  });

  test('routes the media hover tooltip to the hovered collage item', () => {
    const {editor, input} = mountEditor();
    expect(editor.insertRichMedia([
      {type: 'photo', photo: sizedPhoto(213, 600, 400), previewUrl: 'blob:hover-first'},
      {type: 'photo', photo: sizedPhoto(214, 600, 400), previewUrl: 'blob:hover-second'}
    ], {grouped: true})).toBe(true);

    const tooltip = input.querySelector<HTMLElement>('.chat-input-rich-media-tooltip');
    const buttons = tooltip?.querySelectorAll<HTMLButtonElement>('.btn-icon');
    const items = input.querySelectorAll<HTMLElement>('.chat-input-rich-media-item');
    expect(tooltip?.hidden).toBe(false);
    expect(buttons).toHaveLength(2);
    expect(buttons?.[0].getAttribute('aria-label')).toBe(I18n.format(
      'Chat.Input.Editor.Media.Replace',
      true
    ));
    expect(buttons?.[1].getAttribute('aria-label')).toBe(I18n.format(
      'Chat.Input.Editor.Media.Add',
      true
    ));

    items[1].dispatchEvent(new Event('pointerenter'));
    const requested = vi.fn();
    input.addEventListener('chat-input-rich-media-action', requested);
    const mouseDown = new MouseEvent('mousedown', {bubbles: true, cancelable: true});
    buttons?.[1].dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);
    buttons?.[1].click();
    buttons?.[0].click();

    expect(requested).toHaveBeenCalledTimes(2);
    expect((requested.mock.calls[0][0] as CustomEvent).detail).toMatchObject({
      action: 'add',
      activeIndex: 1
    });
    expect((requested.mock.calls[1][0] as CustomEvent).detail).toMatchObject({
      action: 'replace',
      activeIndex: 1
    });
  });

  test('a tracked media item is found after typing, a caption and an edit of its neighbour', () => {
    const {editor} = mountEditor();
    expect(editor.insertRichMedia([
      {type: 'video', document: makeVideo(231)},
      {type: 'video', document: makeVideo(232)}
    ], {grouped: true})).toBe(true);
    const tiptap = (editor as TiptapEditorInternals).editor;
    const place = () => {
      let from = -1;
      tiptap.state.doc.descendants((node, position) => {
        if(node.type.name === 'richMedia') from = position;
      });
      return {activeIndex: 1, from, to: from + tiptap.state.doc.nodeAt(from)!.nodeSize};
    };
    const start = place();
    const find = editor.trackRichMediaItem(start.from, 1);
    expect(find()).toEqual(start);

    tiptap.view.dispatch(tiptap.state.tr.insert(0, tiptap.schema.nodes.paragraph.create(null, tiptap.schema.text('Before'))));
    const moved = place();
    expect(moved.from).toBeGreaterThan(start.from);
    expect(find()).toEqual(moved);

    tiptap.view.dispatch(tiptap.state.tr.insertText('Caption', moved.from + 1));
    expect(place().to).toBeGreaterThan(moved.to);
    expect(find()).toEqual(place());

    expect(editor.replaceRichMediaItem(moved.from, 0, {type: 'photo', photo: makePhoto(233)})).toBe(true);
    expect(find()).toEqual(place());

    expect(editor.addRichMediaItems(moved.from, 0, [{type: 'photo', photo: makePhoto(235)}])).toBe(true);
    expect(find()).toEqual({...place(), activeIndex: 2});
  });

  test('a tracked media item is gone once deleted, even with the same video elsewhere, and back with Undo', () => {
    const {editor} = mountEditor();
    const video = makeVideo(234);
    expect(editor.insertRichMedia([{type: 'video', document: video}])).toBe(true);
    const tiptap = (editor as TiptapEditorInternals).editor;
    const {nodeSize} = tiptap.state.doc.firstChild!;
    const find = editor.trackRichMediaItem(0, 0);
    expect(find()).toEqual({activeIndex: 0, from: 0, to: nodeSize});

    tiptap.view.dispatch(tiptap.state.tr.insert(
      nodeSize,
      tiptap.schema.nodeFromJSON(structuredClone(tiptap.state.doc.firstChild!.toJSON()))
    ));
    tiptap.view.dispatch(closeHistory(tiptap.state.tr.delete(0, nodeSize)));
    expect(tiptap.state.doc.firstChild!.type.name).toBe('richMedia');
    expect(find()).toBeUndefined();

    expect(editor.undo()).toBe(true);
    expect(find()).toEqual({activeIndex: 0, from: 0, to: nodeSize});
  });

  test('a tracked copy of a media item is not taken for the original', () => {
    const {editor} = mountEditor();
    expect(editor.insertRichMedia([{type: 'photo', photo: makePhoto(236)}])).toBe(true);
    const tiptap = (editor as TiptapEditorInternals).editor;
    const original = tiptap.state.doc.firstChild!;
    const {nodeSize} = original;
    tiptap.view.dispatch(tiptap.state.tr.insert(nodeSize, original));
    const find = editor.trackRichMediaItem(nodeSize, 0);
    expect(find()).toEqual({activeIndex: 0, from: nodeSize, to: nodeSize * 2});

    tiptap.view.dispatch(tiptap.state.tr.delete(0, nodeSize));
    expect(find()).toBeUndefined();
  });

  test('a tracked video that came with a caption is found once a photo is added to it', () => {
    const {editor} = mountEditor();
    const caption = {_: 'pageCaption' as const, text: {_: 'textPlain' as const, text: 'Caption'}, credit: {_: 'textEmpty' as const}};
    expect(editor.setRichMessage({
      _: 'richMessage',
      pFlags: {},
      blocks: [{_: 'pageBlockVideo', pFlags: {}, video_id: 237, caption}],
      documents: [makeVideo(237)],
      photos: []
    })).toBe(true);
    const find = editor.trackRichMediaItem(0, 0);
    expect(editor.addRichMediaItems(0, 0, [{type: 'photo', photo: makePhoto(238)}])).toBe(true);
    expect(find()).toMatchObject({activeIndex: 0, from: 0});
    expect((editor as TiptapEditorInternals).editor.state.doc.textContent).toBe('Caption');
  });

  test('replaces only the active slideshow item and prunes its old resource', () => {
    const {editor} = mountEditor();
    const firstPhoto = makePhoto(221);
    const replacedVideo = makeVideo(222);
    const lastVideo = makeVideo(223);
    const replacement = makePhoto(224);
    const caption = {
      _: 'pageCaption' as const,
      text: {_: 'textBold' as const, text: {_: 'textPlain' as const, text: 'Album'}},
      credit: {_: 'textItalic' as const, text: {_: 'textPlain' as const, text: 'Author'}}
    };

    expect(editor.setRichMessage({
      _: 'richMessage',
      pFlags: {},
      blocks: [{
        _: 'pageBlockSlideshow',
        items: [{
          _: 'pageBlockPhoto',
          pFlags: {spoiler: true},
          photo_id: firstPhoto.id,
          caption: emptyCaption
        }, {
          _: 'pageBlockVideo',
          pFlags: {spoiler: true},
          video_id: replacedVideo.id,
          caption: emptyCaption
        }, {
          _: 'pageBlockVideo',
          pFlags: {},
          video_id: lastVideo.id,
          caption: emptyCaption
        }],
        caption
      }],
      photos: [firstPhoto],
      documents: [replacedVideo, lastVideo]
    })).toBe(true);
    const tiptap = (editor as TiptapEditorInternals).editor;
    let mediaPosition = -1;
    tiptap.state.doc.descendants((node, position) => {
      if(node.type.name !== 'richMedia') return;
      mediaPosition = position;
      return false;
    });

    expect(editor.replaceRichMediaItem(mediaPosition, 1, {
      type: 'photo',
      photo: replacement,
      spoiler: false,
      previewUrl: 'blob:replacement'
    })).toBe(true);

    const rich = editor.getRichMessage();
    const block = rich.input.blocks[0] as PageBlock.pageBlockSlideshow;
    expect(block._).toBe('pageBlockSlideshow');
    expect(block.items).toMatchObject([{
      _: 'pageBlockPhoto',
      pFlags: {spoiler: true},
      photo_id: firstPhoto.id
    }, {
      _: 'pageBlockPhoto',
      pFlags: {spoiler: undefined},
      photo_id: replacement.id
    }, {
      _: 'pageBlockVideo',
      pFlags: {},
      video_id: lastVideo.id
    }]);
    expect(block.caption).toEqual(caption);
    expect(rich.output.photos).toEqual([firstPhoto, replacement]);
    expect(rich.output.documents).toEqual([lastVideo]);
    const attrs = editor.getDocument().content?.[0].attrs;
    expect(attrs?.photos).toEqual([firstPhoto, replacement]);
    expect(attrs?.documents).toEqual([lastVideo]);
    expect(attrs?.previewUrl).toBe('');
    expect(attrs?.previewUrls).toEqual(['', 'blob:replacement', '']);
  });

  test.each([false, true])('an item edited under a spoiler stays under it, in an album: %s', (grouped) => {
    const {editor} = mountEditor();
    expect(editor.insertRichMedia([
      {type: 'photo', photo: makePhoto(225), spoiler: true},
      ...(grouped ? [{type: 'photo' as const, photo: makePhoto(226)}] : [])
    ], {grouped})).toBe(true);
    const {nodeSize} = (editor as TiptapEditorInternals).editor.state.doc.firstChild!;
    expect(editor.beginRichMediaUpload({
      action: 'replace',
      activeIndex: 0,
      id: 'edited',
      items: [{fileName: 'edited.mp4', fileSize: 1, id: 'edited-0', mimeType: 'video/mp4', progress: 0, state: 'preparing', type: 'video'}],
      previewUrls: ['blob:edited'],
      selection: {from: 0, to: nodeSize, type: 'node'}
    })).toBe(true);
    expect(editor.completeRichMediaUpload('edited', [{type: 'video', document: makeVideo(227)}])).toBe(true);

    const block = editor.getRichMessage().input.blocks[0] as PageBlock.pageBlockCollage | PageBlock.pageBlockVideo;
    const items = block._ === 'pageBlockCollage' ? block.items : [block];
    expect(items.map((item) => [item._, !!(item as PageBlock.pageBlockVideo).pFlags.spoiler])).toEqual([
      ['pageBlockVideo', true],
      ...(grouped ? [['pageBlockPhoto', false]] : [])
    ]);
  });

  test('adds visual items after the active item while preserving the media layout and caption', () => {
    const {editor} = mountEditor();
    const first = makePhoto(231);
    const last = makePhoto(232);
    const insertedVideo = makeVideo(233);
    const insertedPhoto = makePhoto(234);

    expect(editor.insertRichMedia([
      {type: 'photo', photo: first, previewUrl: 'blob:first', spoiler: true},
      {type: 'photo', photo: last}
    ], {
      caption: 'Album',
      captionEntities: [{_: 'messageEntityBold', offset: 0, length: 5}],
      grouped: true
    })).toBe(true);
    const tiptap = (editor as TiptapEditorInternals).editor;
    let mediaPosition = -1;
    tiptap.state.doc.descendants((node, position) => {
      if(node.type.name !== 'richMedia') return;
      mediaPosition = position;
      return false;
    });
    tiptap.view.dispatch(
      tiptap.state.tr.setSelection(NodeSelection.create(tiptap.state.doc, mediaPosition))
    );
    expect(editor.toggleRichMediaLayout()).toBe(true);

    expect(editor.addRichMediaItems(mediaPosition, 0, [{
      type: 'video',
      document: insertedVideo,
      spoiler: true,
      previewUrl: 'blob:inserted-video'
    }, {
      type: 'photo',
      photo: insertedPhoto,
      previewUrl: 'blob:inserted-photo'
    }])).toBe(true);

    const rich = editor.getRichMessage();
    const block = rich.input.blocks[0] as PageBlock.pageBlockSlideshow;
    expect(block._).toBe('pageBlockSlideshow');
    expect(block.items.map((item) => item._)).toEqual([
      'pageBlockPhoto',
      'pageBlockVideo',
      'pageBlockPhoto',
      'pageBlockPhoto'
    ]);
    expect(block.items).toMatchObject([{
      pFlags: {spoiler: true},
      photo_id: first.id
    }, {
      pFlags: {spoiler: true},
      video_id: insertedVideo.id
    }, {
      photo_id: insertedPhoto.id
    }, {
      photo_id: last.id
    }]);
    expect(block.caption.text).toEqual({
      _: 'textBold',
      text: {_: 'textPlain', text: 'Album'}
    });
    expect(rich.output.photos).toEqual([first, insertedPhoto, last]);
    expect(rich.output.documents).toEqual([insertedVideo]);
    expect(editor.getDocument().content?.[0].attrs?.previewUrl).toBe('blob:first');
    expect(editor.getDocument().content?.[0].attrs?.previewUrls).toEqual([
      'blob:first',
      'blob:inserted-video',
      'blob:inserted-photo',
      ''
    ]);
  });

  test('converts a single visual item to a collage on add and rejects audio item actions', async() => {
    const {editor, input} = mountEditor();
    const first = makePhoto(241);
    const second = makePhoto(242);
    const audio = makeAudio(243);

    expect(editor.insertRichMedia([{
      type: 'photo',
      photo: first,
      previewUrl: 'blob:first'
    }], {caption: 'Caption'})).toBe(true);
    const tiptap = (editor as TiptapEditorInternals).editor;
    let mediaPosition = -1;
    tiptap.state.doc.descendants((node, position) => {
      if(node.type.name !== 'richMedia') return;
      mediaPosition = position;
      return false;
    });
    expect(editor.addRichMediaItems(mediaPosition, 0, [{
      type: 'photo',
      photo: second
    }])).toBe(true);
    const block = editor.getRichMessage().input.blocks[0] as PageBlock.pageBlockCollage;
    expect(block._).toBe('pageBlockCollage');
    expect(block.items.map((item) => item._)).toEqual([
      'pageBlockPhoto',
      'pageBlockPhoto'
    ]);
    expect(block.caption.text).toEqual({_: 'textPlain', text: 'Caption'});
    expect(editor.addRichMediaItems(mediaPosition, 0, [{
      type: 'audio',
      document: audio
    }])).toBe(false);

    expect(editor.setRichMessage({
      _: 'richMessage',
      pFlags: {},
      blocks: [{
        _: 'pageBlockAudio',
        audio_id: audio.id,
        caption: emptyCaption
      }],
      photos: [],
      documents: [audio]
    })).toBe(true);
    mediaPosition = 0;
    expect(editor.replaceRichMediaItem(mediaPosition, 0, {
      type: 'photo',
      photo: first
    })).toBe(false);
    expect(editor.addRichMediaItems(mediaPosition, 0, [{
      type: 'photo',
      photo: second
    }])).toBe(false);
    const labels = [
      I18n.format('Chat.Input.Editor.Media.Replace', true),
      I18n.format('Chat.Input.Editor.Media.Add', true)
    ];
    const menu = await openRichMediaMenu(input);
    expect(labels.every((label) => !richMediaMenuItem(menu, label))).toBe(true);
  });

  test('removing the active group item prunes resources and promotes the next preview', async() => {
    const {editor, input} = mountEditor();
    const first = makePhoto(251);
    const second = makePhoto(252);

    expect(editor.insertRichMedia([
      {type: 'photo', photo: first, previewUrl: 'blob:first'},
      {type: 'photo', photo: second, previewUrl: 'blob:second'}
    ], {grouped: true})).toBe(true);
    const removeLabel = I18n.format('Chat.Input.Editor.Media.Remove', true);
    const menu = await openRichMediaMenu(input);
    const removeButton = richMediaMenuItem(menu, removeLabel);
    expect(removeButton).not.toBeUndefined();
    removeButton!.click();

    const block = editor.getRichMessage().input.blocks[0] as PageBlock.pageBlockPhoto;
    expect(block._).toBe('pageBlockPhoto');
    expect(block.photo_id).toBe(second.id);
    expect(editor.getRichMessage().output.photos).toEqual([second]);
    const attrs = editor.getDocument().content?.[0].attrs;
    expect(attrs?.photos).toEqual([second]);
    expect(attrs?.documents).toEqual([]);
    expect(attrs?.previewUrl).toBe('blob:second');
    expect(attrs?.previewUrls).toEqual(['blob:second']);
  });

  test.each(['collage', 'slideshow'] as const)(
    'groups selected adjacent visual media as a %s and transfers its first caption through ungroup',
    (layout) => {
      const {editor} = mountEditor();
      const firstPhoto = makePhoto(211);
      const secondPhoto = makePhoto(212);
      const caption = {
        _: 'pageCaption' as const,
        text: {
          _: 'textBold' as const,
          text: {_: 'textPlain' as const, text: 'Album'}
        },
        credit: {
          _: 'textItalic' as const,
          text: {_: 'textPlain' as const, text: 'Photographer'}
        }
      };
      expect(editor.setRichMessage({
        _: 'richMessage',
        pFlags: {},
        blocks: [{
          _: 'pageBlockPhoto',
          pFlags: {},
          photo_id: firstPhoto.id,
          caption
        }, {
          _: 'pageBlockPhoto',
          pFlags: {},
          photo_id: secondPhoto.id,
          caption: emptyCaption
        }],
        photos: [firstPhoto, secondPhoto],
        documents: []
      })).toBe(true);
      const tiptap = (editor as TiptapEditorInternals).editor;
      tiptap.view.dispatch(
        tiptap.state.tr.setSelection(new AllSelection(tiptap.state.doc))
      );

      expect(editor.canGroupSelectedRichMedia()).toBe(true);
      expect(editor.groupSelectedRichMedia(layout)).toBe(true);
      expect(editor.canGroupSelectedRichMedia()).toBe(false);
      let blocks = editor.getRichMessage().input.blocks;
      expect(blocks).toHaveLength(1);
      const grouped = blocks[0] as
        PageBlock.pageBlockCollage |
        PageBlock.pageBlockSlideshow;
      expect(grouped._).toBe(
        layout === 'collage' ? 'pageBlockCollage' : 'pageBlockSlideshow'
      );
      expect(grouped.items.map((item) => item._)).toEqual([
        'pageBlockPhoto',
        'pageBlockPhoto'
      ]);
      expect(grouped.items.every((item) => (
        item._ === 'pageBlockPhoto' &&
        item.caption.text._ === 'textEmpty' &&
        item.caption.credit._ === 'textEmpty'
      ))).toBe(true);
      expect(grouped.caption).toEqual(caption);

      expect(editor.ungroupSelectedRichMedia()).toBe(true);
      blocks = editor.getRichMessage().input.blocks;
      expect(blocks.map((block) => block._)).toEqual([
        'pageBlockPhoto',
        'pageBlockPhoto'
      ]);
      expect((blocks[0] as PageBlock.pageBlockPhoto).caption).toEqual(caption);
      expect((blocks[1] as PageBlock.pageBlockPhoto).caption).toEqual(emptyCaption);
      expect(editor.getRichMessage().output.photos).toEqual([firstPhoto, secondPhoto]);
    }
  );

  test('moves a slideshow from its media menu without recreating its DOM', async() => {
    const {editor, input} = mountEditor();
    expect(editor.insertRichMedia([
      {type: 'photo', photo: makePhoto(123), previewUrl: 'blob:menu-first'},
      {type: 'photo', photo: makePhoto(124), previewUrl: 'blob:menu-second'}
    ], {grouped: true})).toBe(true);
    expect(editor.getDocument().content?.[0].attrs?.previewUrls).toEqual([
      'blob:menu-first',
      'blob:menu-second'
    ]);
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(tiptap.state.tr.setSelection(
      NodeSelection.create(tiptap.state.doc, 0)
    ));
    expect(editor.toggleRichMediaLayout()).toBe(true);

    const slideshow = input.querySelector<HTMLElement>(`.${slideshowStyles.Slideshow}`)!;
    const items = [...input.querySelectorAll<HTMLElement>('.chat-input-rich-media-item')];
    const images = [...input.querySelectorAll<HTMLImageElement>(
      'img.media-photo:not(.chat-input-rich-media-side-fill)'
    )];
    expect(images.map((image) => image.getAttribute('src'))).toEqual([
      'blob:menu-first',
      'blob:menu-second'
    ]);
    const menu = await openRichMediaMenu(input, 0);
    richMediaMenuItem(
      menu,
      I18n.format('Chat.Input.Editor.Media.Next', true)
    )!.click();

    expect(input.querySelector(`.${slideshowStyles.Slideshow}`)).toBe(slideshow);
    expect([...input.querySelectorAll('.chat-input-rich-media-item')]).toEqual(items);
    expect([...input.querySelectorAll(
      'img.media-photo:not(.chat-input-rich-media-side-fill)'
    )]).toEqual(images);
    expect(items[0].hasAttribute('data-active')).toBe(false);
    expect(items[1].hasAttribute('data-active')).toBe(true);
    expect(slideshow.querySelector<HTMLElement>(
      `.${slideshowStyles.Items}`
    )?.style.transform).toBe(slideAt(1));
  });

  test('toggles a media spoiler without recreating its item or image', async() => {
    const {editor, input} = mountEditor();
    const previewUrl = 'blob:stable-spoiler-photo';
    expect(editor.insertRichMedia([{
      type: 'photo',
      photo: makePhoto(201),
      previewUrl
    }])).toBe(true);

    const item = input.querySelector<HTMLElement>('.chat-input-rich-media-item');
    const image = item?.querySelector<HTMLImageElement>('img.media-photo');
    expect(item).not.toBeNull();
    expect(image?.getAttribute('src')).toBe(previewUrl);
    expect(item?.hasAttribute('data-spoiler')).toBe(false);

    const menu = await openRichMediaMenu(input);
    const spoiler = richMediaMenuItem(
      menu,
      I18n.format('Chat.Input.Editor.Media.Spoiler', true)
    );
    expect(spoiler).not.toBeUndefined();
    spoiler!.click();

    const block = editor.getRichMessage().input.blocks[0] as PageBlock.pageBlockPhoto;
    expect(block._).toBe('pageBlockPhoto');
    expect(block.pFlags.spoiler).toBe(true);
    expect(input.querySelector('.chat-input-rich-media-item')).toBe(item);
    expect(input.querySelector('.chat-input-rich-media-item img.media-photo')).toBe(image);
    expect(item?.hasAttribute('data-spoiler')).toBe(true);
    expect(input.querySelector('.chat-input-rich-media')?.hasAttribute('data-spoiler')).toBe(true);

    expect(editor.undo()).toBe(true);
    expect(input.querySelector('.chat-input-rich-media-item')).toBe(item);
    expect(input.querySelector('.chat-input-rich-media-item img.media-photo')).toBe(image);
    expect(item?.hasAttribute('data-spoiler')).toBe(false);

    expect(editor.redo()).toBe(true);
    expect(input.querySelector('.chat-input-rich-media-item')).toBe(item);
    expect(input.querySelector('.chat-input-rich-media-item img.media-photo')).toBe(image);
    expect(item?.hasAttribute('data-spoiler')).toBe(true);
  });

  test('toggles a slideshow item spoiler without recreating the slideshow or its items', async() => {
    const {editor, input} = mountEditor();
    expect(editor.insertRichMedia([
      {type: 'photo', photo: makePhoto(202), previewUrl: 'blob:slideshow-first'},
      {type: 'photo', photo: makePhoto(203), previewUrl: 'blob:slideshow-second'}
    ], {grouped: true})).toBe(true);

    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(
      tiptap.state.tr.setSelection(NodeSelection.create(tiptap.state.doc, 0))
    );
    expect(editor.toggleRichMediaLayout()).toBe(true);

    const slideshow = input.querySelector<HTMLElement>(
      '.chat-input-rich-media[data-rich-media-layout="slideshow"]'
    );
    const items = Array.from(
      input.querySelectorAll<HTMLElement>('.chat-input-rich-media-item')
    );
    expect(slideshow).not.toBeNull();
    expect(slideshow?.querySelector('.chat-input-rich-media-slideshow')).not.toBeNull();
    expect(items).toHaveLength(2);

    const menu = await openRichMediaMenu(input, 1);
    richMediaMenuItem(
      menu,
      I18n.format('Chat.Input.Editor.Media.Spoiler', true)
    )!.click();

    const block = editor.getRichMessage().input.blocks[0] as PageBlock.pageBlockSlideshow;
    expect((block.items[1] as PageBlock.pageBlockPhoto).pFlags.spoiler).toBe(true);
    expect(input.querySelector(
      '.chat-input-rich-media[data-rich-media-layout="slideshow"]'
    )).toBe(slideshow);
    expect(Array.from(
      input.querySelectorAll('.chat-input-rich-media-item')
    )).toEqual(items);
    expect(items[0].hasAttribute('data-spoiler')).toBe(false);
    expect(items[1].hasAttribute('data-spoiler')).toBe(true);
  });

  test('inserts repeated clipboard media after the media whose caption is focused', () => {
    const {editor, input} = mountEditor();
    const photo = makePhoto(294);
    const media = {
      type: 'photo' as const,
      photo,
      previewUrl: 'blob:repeated-clipboard-photo'
    };
    const insertPaste = (id: string) => {
      expect(editor.beginRichMediaUploads([{
        grouped: false,
        id,
        items: [{
          id: `${id}-0`,
          progress: 1,
          state: 'ready',
          type: 'photo'
        }],
        previewUrls: [media.previewUrl],
        selection: editor.captureSelection()
      }])).toBe(true);
      expect(editor.completeRichMediaUpload(id, [media])).toBe(true);
    };

    insertPaste('repeated-paste-1');
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(tiptap.state.tr.setSelection(
      TextSelection.create(tiptap.state.doc, 1)
    ));
    insertPaste('repeated-paste-2');

    const mediaNodes = logicalContent(tiptap).filter(({type}) => type === 'richMedia');
    expect(mediaNodes).toHaveLength(2);
    expect(mediaNodes.map(({attrs}) => attrs?.block?.photo_id))
    .toEqual([photo.id, photo.id]);
    expect(input.querySelectorAll('.chat-input-rich-media')).toHaveLength(2);
  });

  test('deletes the current media from its empty caption instead of the media above', () => {
    const {editor, input} = mountEditor();
    const first = makePhoto(297);
    const second = makePhoto(298);

    expect(editor.insertRichMedia([
      {type: 'photo', photo: first, previewUrl: 'blob:first-backspace-photo'},
      {type: 'photo', photo: second, previewUrl: 'blob:second-backspace-photo'}
    ])).toBe(true);
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(closeHistory(tiptap.state.tr));
    const secondPosition = tiptap.state.doc.firstChild!.nodeSize;
    expect(tiptap.state.doc.nodeAt(secondPosition)?.type.name).toBe('richMedia');
    tiptap.view.dispatch(tiptap.state.tr.setSelection(
      TextSelection.create(tiptap.state.doc, secondPosition + 1)
    ));
    expect(tiptap.state.selection.$from.parent.type.name).toBe('richMedia');
    expect(tiptap.state.selection.$from.parentOffset).toBe(0);

    const backspace = new KeyboardEvent('keydown', {key: 'Backspace'});
    expect(tiptap.view.someProp(
      'handleKeyDown',
      (handler) => handler(tiptap.view, backspace)
    )).toBe(true);
    const media = logicalContent(tiptap).filter(({type}) => type === 'richMedia');
    expect(media).toHaveLength(1);
    expect(media[0].attrs?.block).toMatchObject({
      _: 'pageBlockPhoto',
      photo_id: first.id
    });
    expect(input.querySelectorAll('.chat-input-rich-media')).toHaveLength(1);

    expect(editor.undo()).toBe(true);
    expect(logicalContent(tiptap).filter(({type}) => type === 'richMedia'))
    .toHaveLength(2);
  });

  test('selects the current media at the start of a non-empty caption', () => {
    const {editor} = mountEditor();
    expect(editor.insertRichMedia([
      {type: 'photo', photo: makePhoto(295), previewUrl: 'blob:first-caption-photo'},
      {type: 'photo', photo: makePhoto(296), previewUrl: 'blob:second-caption-photo'}
    ])).toBe(true);
    const tiptap = (editor as TiptapEditorInternals).editor;
    const secondPosition = tiptap.state.doc.firstChild!.nodeSize;
    const captionTransaction = tiptap.state.tr.insertText('Caption', secondPosition + 1);
    tiptap.view.dispatch(captionTransaction.setSelection(TextSelection.create(
      captionTransaction.doc,
      secondPosition + 1
    )));

    const backspace = new KeyboardEvent('keydown', {key: 'Backspace'});
    expect(tiptap.view.someProp(
      'handleKeyDown',
      (handler) => handler(tiptap.view, backspace)
    )).toBe(true);
    expect(logicalContent(tiptap).filter(({type}) => type === 'richMedia'))
    .toHaveLength(2);
    expect(tiptap.state.selection).toBeInstanceOf(NodeSelection);
    expect(tiptap.state.selection.from).toBe(secondPosition);
  });

  test.each(['taskList', 'details'].flatMap((container) => ['', 'Caption'].map((caption) => ({container, caption}))))(
    'Backspace after nested media removes its empty paragraph in $container with caption=$caption',
    ({container, caption}) => {
      const {editor} = mountEditor(undefined, {enableBlockSelection: false});
      const media: JSONContent = {
        type: 'richMedia',
        attrs: {block: {_: 'pageBlockPhoto', pFlags: {}, photo_id: '298', caption: emptyCaption}},
        content: caption ? [{type: 'text', text: caption}] : undefined
      };
      const content = [{type: 'paragraph', content: [{type: 'text', text: 'Before'}]}, media, {type: 'paragraph'}];
      expect(editor.setDocument({type: 'doc', content: [container === 'taskList' ? {
        type: 'taskList', content: [{type: 'taskItem', content}]
      } : {
        type: 'details', attrs: {open: true}, content: [
          {type: 'detailsSummary', content: [{type: 'text', text: 'Summary'}]},
          {type: 'detailsBody', content}
        ]
      }]})).toBe(true);
      const tiptap = (editor as TiptapEditorInternals).editor;
      let mediaPosition!: number;
      tiptap.state.doc.descendants((node, position) => {
        if(node.type.name === 'richMedia') mediaPosition = position;
      });
      const mediaBefore = tiptap.state.doc.nodeAt(mediaPosition)!;
      const paragraphPosition = mediaPosition + mediaBefore.nodeSize;
      editor.restoreSelection({from: paragraphPosition + 1, to: paragraphPosition + 1}, false);
      const before = editor.getDocument();
      const sizeBefore = tiptap.state.doc.content.size;
      expect(tiptap.view.someProp('handleKeyDown', (handler) => handler(tiptap.view, new KeyboardEvent('keydown', {key: 'Backspace'})))).toBe(true);
      expect(tiptap.state.doc.content.size).toBe(sizeBefore - 2);
      expect(tiptap.state.doc.nodeAt(mediaPosition)?.toJSON()).toEqual(mediaBefore.toJSON());
      expect(tiptap.state.selection).toBeInstanceOf(TextSelection);
      expect(tiptap.state.selection.from).toBe(mediaPosition + 1 + caption.length);
      const after = editor.getDocument();
      expect(editor.undo()).toBe(true);
      expect(editor.getDocument()).toEqual(before);
      expect(tiptap.state.selection.from).toBe(paragraphPosition + 1);
      expect(editor.redo()).toBe(true);
      expect(editor.getDocument()).toEqual(after);
      expect(tiptap.state.selection.from).toBe(mediaPosition + 1 + caption.length);
    }
  );

  test('updates media tooltip and menu button aria-label/title on live language switch', async() => {
    onTestFinished(() => {
      I18n.applyDirection('en');
      applyLocalLangPack();
    });
    await applyCachedLangPack('en', {
      'Chat.Input.Editor.Media.Replace': 'Replace media',
      'Chat.Input.Editor.Media.Add': 'Add media',
      'MultiAccount.More': 'More'
    });

    const {editor, input} = mountEditor();
    expect(editor.insertRichMedia([{
      type: 'photo',
      photo: sizedPhoto(299, 600, 400),
      previewUrl: 'blob:lang-switch-photo'
    }])).toBe(true);

    const [replaceButton, addButton] = Array.from(
      input.querySelectorAll<HTMLButtonElement>('.chat-input-rich-media-tooltip .btn-icon')
    );
    const moreButton = input.querySelector<HTMLElement>('.chat-input-rich-media-more.btn-icon');

    expect(replaceButton.getAttribute('aria-label')).toBe('Replace media');
    expect(replaceButton.title).toBe('Replace media');
    expect(addButton.getAttribute('aria-label')).toBe('Add media');
    expect(addButton.title).toBe('Add media');
    expect(moreButton?.getAttribute('aria-label')).toBe('More');
    expect(moreButton?.title).toBe('More');

    await applyCachedLangPack('ru', {
      'Chat.Input.Editor.Media.Replace': 'Заменить медиа',
      'Chat.Input.Editor.Media.Add': 'Добавить медиа',
      'MultiAccount.More': 'Ещё'
    });

    expect(replaceButton.getAttribute('aria-label')).toBe('Заменить медиа');
    expect(replaceButton.title).toBe('Заменить медиа');
    expect(addButton.getAttribute('aria-label')).toBe('Добавить медиа');
    expect(addButton.title).toBe('Добавить медиа');
    expect(moreButton?.getAttribute('aria-label')).toBe('Ещё');
    expect(moreButton?.title).toBe('Ещё');
  });
});
