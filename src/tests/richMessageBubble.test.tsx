// @vitest-environment ./src/tests/domEnv.ts
import {createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import type {JSX} from 'solid-js';
import type {Message, Page, RichMessage} from '@layer';
import changeBubble from '@components/chat/changeBubble';
import {getRichQuoteRest} from '@components/chat/richQuoteSources';
import {paragraph, plain} from '@/tests/helpers/richText';
import Modes from '@config/modes';

const richMessageMocks = vi.hoisted(() => ({
  getRichMessage: vi.fn(),
  readPage: undefined as (() => Page.page) | undefined,
  openInstantView: vi.fn()
}));

vi.mock('@components/chat/changeBubble', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@components/chat/changeBubble')>();
  return {default: vi.fn(actual.default)};
});
const changeBubbleSpy = vi.mocked(changeBubble);

vi.mock('@components/browser', () => ({
  openInstantViewInAppBrowser: richMessageMocks.openInstantView
}));

vi.mock('@components/instantView', () => ({
  InstantViewBlocks: (props: {afterBlocks?: JSX.Element, page: Page.page | (() => Page.page)}) => {
    richMessageMocks.readPage = () => typeof props.page === 'function' ? props.page() : props.page;
    return <div data-instant-view-blocks="">{props.afterBlocks}</div>;
  },
  TimeHostParagraph: (props: {timeSlot: (slot: HTMLElement) => void, children: JSX.Element}) => (
    <p>{props.children}<span ref={props.timeSlot} /></p>
  ),
  hasInstantViewDisabledNavigation(options?: {noLinks?: boolean, noNavigation?: boolean}) {
    return !!(options?.noNavigation || options?.noLinks);
  },
  readReactiveInstantViewValue<T>(value: T | (() => T)) {
    return typeof value === 'function' ? (value as () => T)() : value;
  }
}));

vi.mock('@components/chat/bubbleParts/solidMessageText', () => ({
  MessageTextStreamingTail: () => <span data-streaming-tail="" />
}));

vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  default: (props: {children: JSX.Element}) => props.children,
  hotReloadGuard: {}
}));

vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({
    i18n: (key: string) => key,
    rootScope: {
      managers: {
        appMessagesManager: {
          getRichMessage: richMessageMocks.getRichMessage
        }
      }
    }
  })
}));

vi.mock('@lib/richMessage', async(importOriginal) => ({
  ...await importOriginal<typeof import('@lib/richMessage')>(),
  getRichMessageBubbleEdges: (blocks: Page.page['blocks']) => ({
    firstMedia: -1,
    firstText: -1,
    lastMedia: blocks[blocks.length - 1]?._ === 'pageBlockPhoto' ? blocks.length - 1 : -1,
    lastParagraph: -1
  }),
  isRichMessageFullWidth: (blocks: Page.page['blocks']) => blocks.some((block) => block._ === 'pageBlockTable'),
  isRichMessagePart: (richMessage: RichMessage) => !!richMessage.pFlags.part,
  richMessageToPage: (richMessage: RichMessage): Page.page => ({
    _: 'page',
    pFlags: {...richMessage.pFlags},
    url: '',
    blocks: richMessage.blocks,
    photos: richMessage.photos,
    documents: richMessage.documents,
    views: 0
  })
}));

let RichMessageBubble: typeof import('@components/chat/bubbles/richMessage')['RichMessageBubble'];
type RichMessageBubbleLayout = import('@components/chat/bubbles/richMessage').RichMessageBubbleLayout;
type MessageTextRevealCoordinator = import('@components/chat/bubbleParts/solidMessageText').MessageTextRevealCoordinator;

beforeAll(async() => {
  ({RichMessageBubble} = await import('@components/chat/bubbles/richMessage'));
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return {promise, resolve, reject};
}

const peerId = 10 as PeerId;

function message(): Message.message {
  return {
    _: 'message',
    pFlags: {},
    id: 100,
    mid: 100,
    peer_id: {_: 'peerUser', user_id: peerId},
    peerId,
    date: 1,
    message: ''
  };
}

function richMessage(part = true): RichMessage {
  return {
    _: 'richMessage',
    pFlags: part ? {part: true} : {},
    blocks: [{_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'answer'}}],
    photos: [],
    documents: []
  };
}

function page(rich = richMessage()): Page.page {
  return {
    _: 'page',
    pFlags: {...rich.pFlags},
    url: '',
    blocks: rich.blocks,
    photos: rich.photos,
    documents: rich.documents,
    views: 0
  };
}

describe('RichMessageBubble Read More lifecycle', () => {
  afterEach(() => {
    richMessageMocks.getRichMessage.mockReset();
    richMessageMocks.openInstantView.mockReset();
    changeBubbleSpy.mockClear();
  });

  function mountPart() {
    const [state, setState] = createSignal({message: message(), rich: richMessage(), revision: 1});
    const host = document.createElement('div');
    document.body.append(host);
    const dispose = render(() => (
      <RichMessageBubble
        message={() => state().message}
        richMessage={() => state().rich}
        page={() => page(state().rich)}
        phase="final"
        sourceRevision={() => state().revision}
      />
    ), host);
    const edit = (changes: Partial<ReturnType<typeof state>>) => setState({...state(), ...changes});
    return {host, edit, unmount: () => (dispose(), host.remove())};
  }

  test('drops an in-flight page when links become disabled and allows a fresh request later', async() => {
    const request = deferred<RichMessage>();
    richMessageMocks.getRichMessage.mockReturnValueOnce(request.promise);
    let navigationDisabled = false;
    const getPolicy = () => ({noNavigation: navigationDisabled});
    const [richTextOptions, setRichTextOptions] = createSignal(getPolicy(), {equals: false});
    const refreshPolicy = () => setRichTextOptions(getPolicy());
    const host = document.createElement('div');
    document.body.append(host);
    const value = richMessage();
    const dispose = render(() => (
      <RichMessageBubble
        message={message()}
        richMessage={value}
        page={page(value)}
        phase="final"
        richTextOptions={richTextOptions}
      />
    ), host);

    const button = host.querySelector('button')!;
    button.click();
    expect(richMessageMocks.getRichMessage).toHaveBeenCalledTimes(1);

    navigationDisabled = true;
    refreshPolicy();
    await Promise.resolve();
    request.resolve(richMessage(false));
    await Promise.resolve();
    await Promise.resolve();

    expect(richMessageMocks.openInstantView).not.toHaveBeenCalled();
    expect(button.disabled).toBe(true);

    richMessageMocks.getRichMessage.mockResolvedValueOnce(richMessage(false));
    navigationDisabled = false;
    refreshPolicy();
    await Promise.resolve();
    button.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(richMessageMocks.getRichMessage).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(richMessageMocks.readPage?.()?.pFlags.part).toBeUndefined());
    expect(richMessageMocks.openInstantView).not.toHaveBeenCalled();

    dispose();
    host.remove();
  });

  test('offers Read More only after streaming ends', async() => {
    const [phase, setPhase] = createSignal<'streaming' | 'final'>('streaming');
    const host = document.createElement('div');
    document.body.append(host);
    const value = richMessage();
    const dispose = render(() => (
      <RichMessageBubble
        message={message()}
        richMessage={value}
        page={page(value)}
        phase={phase}
      />
    ), host);

    expect(host.querySelector('button')).toBeNull();
    expect(host.querySelector('[data-streaming-tail]')).toBeNull();

    setPhase('final');
    await Promise.resolve();

    expect(host.querySelector('button')).not.toBeNull();

    dispose();
    host.remove();
  });

  test('new reactions leave a message read whole open and ask for nothing', async() => {
    const whole = richMessage(false);
    richMessageMocks.getRichMessage.mockResolvedValueOnce(whole);
    const {host, edit, unmount} = mountPart();

    host.querySelector('button')!.click();
    await vi.waitFor(() => expect(richMessageMocks.readPage?.()?.blocks).toBe(whole.blocks));

    for(const revision of [2, 3]) {
      edit({rich: richMessage(), revision});
      await Promise.resolve();
      expect(richMessageMocks.readPage?.()?.blocks).toBe(whole.blocks);
      expect(host.querySelector('button')).toBeNull();
    }
    expect(richMessageMocks.getRichMessage).toHaveBeenCalledTimes(1);

    unmount();
  });

  test('an edit of the text folds a message read whole though its part is the same: the rest may be what changed', async() => {
    richMessageMocks.getRichMessage.mockResolvedValueOnce(richMessage(false));
    const {host, edit, unmount} = mountPart();

    host.querySelector('button')!.click();
    await vi.waitFor(() => expect(host.querySelector('button')).toBeNull());

    edit({message: {...message(), edit_date: 2}, rich: richMessage(), revision: 2});
    await vi.waitFor(() => expect(host.querySelector('button')).not.toBeNull());

    unmount();
  });

  test('drops the cached full page when an edit changes the part', async() => {
    const first = richMessage(false);
    const second = richMessage(false);
    richMessageMocks.getRichMessage
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second);
    const {host, edit, unmount} = mountPart();

    host.querySelector('button')!.click();
    await vi.waitFor(() => expect(richMessageMocks.readPage?.()?.blocks).toBe(first.blocks));
    expect(richMessageMocks.getRichMessage).toHaveBeenCalledTimes(1);
    expect(host.querySelector('button')).toBeNull();
    expect(richMessageMocks.openInstantView).not.toHaveBeenCalled();

    edit({rich: {...richMessage(), blocks: [paragraph(plain('edited'))]}, revision: 2});
    await vi.waitFor(() => expect(host.querySelector('button')).not.toBeNull());
    expect(richMessageMocks.readPage?.()?.pFlags.part).toBe(true);
    host.querySelector('button')!.click();
    await vi.waitFor(() => expect(richMessageMocks.readPage?.()?.blocks).toBe(second.blocks));
    expect(richMessageMocks.getRichMessage).toHaveBeenCalledTimes(2);
    expect(richMessageMocks.openInstantView).not.toHaveBeenCalled();

    unmount();
  });

  test('does not publish async page or queued layout work after disposal', async() => {
    const request = deferred<RichMessage>();
    richMessageMocks.getRichMessage.mockReturnValueOnce(request.promise);
    const onTextLayout = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const value = richMessage();
    const dispose = render(() => (
      <RichMessageBubble
        message={message()}
        richMessage={value}
        page={page(value)}
        phase="final"
        onTextLayout={onTextLayout}
      />
    ), host);

    host.querySelector('button')!.click();
    dispose();
    request.resolve(richMessage(false));
    await Promise.resolve();
    await Promise.resolve();

    expect(richMessageMocks.openInstantView).not.toHaveBeenCalled();
    expect(onTextLayout).not.toHaveBeenCalled();
    host.remove();
  });

  test('the whole message takes the part\'s place as the chat changes the bubble, not before', async() => {
    let applyChange!: () => void;
    changeBubbleSpy.mockImplementationOnce((element, callback) => {
      applyChange = callback;
      return Promise.resolve();
    });
    richMessageMocks.getRichMessage.mockResolvedValueOnce(richMessage(false));
    const {host, unmount} = mountPart();

    host.querySelector('button')!.click();
    await vi.waitFor(() => expect(changeBubbleSpy).toHaveBeenCalledTimes(1));
    const [element, , options] = changeBubbleSpy.mock.calls[0];
    expect(element).toBe(host.firstElementChild);
    expect(options).toEqual({downward: true});
    expect(richMessageMocks.readPage?.()?.pFlags.part).toBe(true);
    expect(host.querySelector('button')!.getAttribute('aria-disabled')).toBe('true');

    applyChange();
    await Promise.resolve();
    expect(richMessageMocks.readPage?.()?.pFlags.part).toBeUndefined();
    expect(host.querySelector('button')).toBeNull();

    unmount();
  });

  test('new reactions leave a message drawn whole from the start open, too', async() => {
    const whole = richMessage(false);
    whole.blocks.push(paragraph(plain('the rest')));
    const [state, setState] = createSignal({rich: whole, revision: 1});
    const host = document.createElement('div');
    document.body.append(host);
    const dispose = render(() => (
      <RichMessageBubble
        message={message()}
        richMessage={() => state().rich}
        page={() => page(state().rich)}
        phase="final"
        sourceRevision={() => state().revision}
      />
    ), host);

    for(const revision of [2, 3]) {
      setState({rich: richMessage(), revision});
      await Promise.resolve();
      expect(host.querySelector('button')).toBeNull();
      expect(richMessageMocks.readPage?.()?.blocks).toBe(whole.blocks);
    }
    expect(richMessageMocks.getRichMessage).not.toHaveBeenCalled();

    dispose();
    host.remove();
  });

  test('with the a11y layer, the focus goes from "Read more", gone, to the message it opened', async() => {
    const a11y = Modes.a11y;
    Modes.a11y = true;
    richMessageMocks.getRichMessage.mockResolvedValueOnce(richMessage(false));
    const {host, unmount} = mountPart();

    const button = host.querySelector('button')!;
    button.focus();
    button.click();
    expect(button.disabled).toBe(false);
    expect(document.activeElement).toBe(button);

    await vi.waitFor(() => expect(host.querySelector('button')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(host.firstElementChild));

    unmount();
    Modes.a11y = a11y;
  });

  test('a jump to a quote in the rest of a part asks for the rest at once and shows it once its scroll is over', async() => {
    const a11y = Modes.a11y;
    Modes.a11y = true;
    const whole = richMessage(false);
    whole.blocks = [...whole.blocks, paragraph(plain('the rest'))];
    richMessageMocks.getRichMessage.mockResolvedValueOnce(whole);
    const {host, unmount} = mountPart();

    const rest = getRichQuoteRest(host.firstElementChild!)!;
    expect(rest.holds('swe', 2)).toBe(false);
    expect(rest.holds('the rest', 7)).toBe(true);
    expect(rest.holds('the rest')).toBe(true);

    const scroll = deferred<void>();
    const shown = rest.open(scroll.promise);
    await vi.waitFor(() => expect(richMessageMocks.getRichMessage).toHaveBeenCalledTimes(1));
    expect(host.querySelector('button')!.getAttribute('aria-busy')).toBe('true');
    await Promise.resolve();
    expect(changeBubbleSpy).not.toHaveBeenCalled();

    scroll.resolve();
    expect(await shown).toBe(true);
    expect(richMessageMocks.readPage?.()?.blocks).toBe(whole.blocks);
    expect(getRichQuoteRest(host.firstElementChild!)).toBeUndefined();
    expect(document.activeElement).toBe(document.body);

    unmount();
    Modes.a11y = a11y;
  });
});

describe('RichMessageBubble width', () => {
  test('is as wide as a message gets while the page has a block that takes the whole width', async() => {
    const value = richMessage(false);
    const [current, setCurrent] = createSignal(page(value));
    const host = document.createElement('div');
    document.body.append(host);
    const layouts: RichMessageBubbleLayout[] = [];
    const dispose = render(() => (
      <RichMessageBubble
        message={message()}
        richMessage={value}
        page={current}
        phase="final"
        onBubbleLayout={(layout) => layouts.push(layout)}
      />
    ), host);
    const wrapper = host.firstElementChild as HTMLElement;
    const isFull = () => [...wrapper.classList].some((name) => /RichMessageWrapperFull/.test(name));
    const isBubbleFull = () => !!layouts[layouts.length - 1]?.fullWidth;

    expect(isFull()).toBe(false);
    expect(isBubbleFull()).toBe(false);

    setCurrent({...page(value), blocks: [...value.blocks, {_: 'pageBlockTable', pFlags: {}, title: {_: 'textEmpty'}, rows: []}]});
    await Promise.resolve();
    expect(isFull()).toBe(true);
    expect(isBubbleFull()).toBe(true);

    setCurrent(page(value));
    await Promise.resolve();
    expect(isFull()).toBe(false);
    expect(isBubbleFull()).toBe(false);

    dispose();
    host.remove();
  });
});

describe('RichMessageBubble time over its last media', () => {
  const photo: Page.page['blocks'][number] = {
    _: 'pageBlockPhoto',
    pFlags: {},
    photo_id: '1',
    caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}
  };
  const withPhoto = (part: boolean): RichMessage => ({...richMessage(part), blocks: [...richMessage(part).blocks, photo]});

  function mount(props: {rich: RichMessage, page: () => Page.page, showTail?: () => boolean, phase?: () => 'streaming' | 'final'}) {
    const layouts: RichMessageBubbleLayout[] = [];
    const host = document.createElement('div');
    document.body.append(host);
    const dispose = render(() => (
      <RichMessageBubble
        message={message()}
        richMessage={props.rich}
        page={props.page}
        phase={props.phase ? props.phase() : 'final'}
        revealCoordinator={props.showTail ? {showTail: props.showTail} as unknown as MessageTextRevealCoordinator : undefined}
        onBubbleLayout={(layout) => layouts.push(layout)}
      />
    ), host);
    const layout = () => layouts[layouts.length - 1];
    return {
      host,
      layout,
      overMedia: () => !!layout()?.timeOverMedia,
      isMediaLast: () => [...(host.firstElementChild as HTMLElement).classList].some((name) => /RichMessageWrapperMediaLast/.test(name)),
      dispose: () => {
        dispose();
        host.remove();
      }
    };
  }

  test('the time goes over media the message ends with, and back as an edit ends it with text', async() => {
    const value = withPhoto(false);
    const [current, setCurrent] = createSignal(page(value));
    const mounted = mount({rich: value, page: current});
    expect(mounted.overMedia()).toBe(true);
    expect(mounted.isMediaLast()).toBe(true);

    setCurrent(page(richMessage(false)));
    await Promise.resolve();
    expect(mounted.overMedia()).toBe(false);
    expect(mounted.isMediaLast()).toBe(false);

    setCurrent(page(value));
    await Promise.resolve();
    expect(mounted.overMedia()).toBe(true);

    mounted.dispose();
    expect(mounted.overMedia()).toBe(false);
  });

  test('not while "Read more" or the tail of an answer still coming is drawn after the media', async() => {
    const part = withPhoto(true);
    const reading = mount({rich: part, page: () => page(part)});
    expect(reading.overMedia()).toBe(false);
    reading.dispose();

    const final = withPhoto(false);
    const [coming, setComing] = createSignal(true);
    const streaming = mount({rich: final, page: () => page(final), showTail: coming});
    expect(streaming.overMedia()).toBe(false);
    setComing(false);
    await Promise.resolve();
    expect(streaming.overMedia()).toBe(true);
    streaming.dispose();
  });

  test('a part has its time at the end of its "Read more" line, the next line of its text', async() => {
    const part = richMessage(true);
    richMessageMocks.getRichMessage.mockResolvedValueOnce(richMessage(false));
    const {host, layout, dispose} = mount({rich: part, page: () => page(part)});

    const button = host.querySelector('button')!;
    expect(host.querySelector('[data-instant-view-blocks]')!.contains(button)).toBe(true);
    expect(layout().timeSlot).toBeTruthy();
    expect(layout().timeSlot!.parentElement).toBe(button.parentElement);
    expect(layout().timeText).toBeTruthy();

    button.click();
    await vi.waitFor(() => expect(host.querySelector('button')).toBeNull());
    expect(layout().timeSlot).toBeUndefined();

    dispose();
  });

  test('not while the answer is still being streamed, even before its tail is shown', async() => {
    const final = withPhoto(false);
    const [phase, setPhase] = createSignal<'streaming' | 'final'>('streaming');
    const mounted = mount({rich: final, page: () => page(final), phase});
    expect(mounted.overMedia()).toBe(false);
    setPhase('final');
    await Promise.resolve();
    expect(mounted.overMedia()).toBe(true);
    mounted.dispose();
  });
});
