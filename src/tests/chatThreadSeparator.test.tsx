// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/helpers/a11yLayer';
import '@helpers/peerIdPolyfill';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  setInnerPeer: vi.fn()
}));

vi.mock('@environment/touchSupport', () => ({default: true}));

vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({
    appImManager: {setInnerPeer: mocks.setInnerPeer},
    PeerTitleTsx: (props: {ref?: (element: HTMLElement) => void}) => (
      <span ref={props.ref}>Topic</span>
    )
  })
}));

vi.mock('@components/iconTsx', () => ({
  IconTsx: () => <span />
}));

import ChatThreadSeparator from '@components/chat/bubbleParts/chatThreadSeparator';

class IntersectionObserverMock {
  public static instances: IntersectionObserverMock[] = [];
  public readonly options: IntersectionObserverInit;

  constructor(public readonly callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
    this.options = options;
    IntersectionObserverMock.instances.push(this);
  }

  public observe() {}
  public unobserve() {}
  public disconnect() {}
  public takeRecords(): IntersectionObserverEntry[] { return []; }
  public root: Element | Document | null = null;
  public rootMargin = '';
  public scrollMargin = '';
  public thresholds: ReadonlyArray<number> = [];
}

function press(action: Element, pointerType: 'mouse' | 'touch') {
  action.dispatchEvent(Object.assign(new Event('pointerdown', {bubbles: true}), {pointerType}));
  action.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
}

function mountSeparator() {
  const scrollContainer = document.createElement('div');
  const floatingSeparatorsContainer = document.createElement('div');
  const bubble = document.createElement('div');
  const separator = new ChatThreadSeparator;
  const bubbles = {
    scrollable: {container: scrollContainer},
    floatingSeparatorsContainer,
    chat: {chatPaddingTop: [() => 94], selection: {isSelecting: false}},
    separatorIntersectorRoot: undefined
  } as any;

  separator.feedProps({
    bubbles,
    peerId: 100 as PeerId,
    threadId: 50,
    targetPeerId: 100 as PeerId,
    targetThreadId: 50,
    index: 0
  });
  bubble.append(separator);
  scrollContainer.append(bubble);
  document.body.append(scrollContainer, floatingSeparatorsContainer);

  return {bubbles, floatingSeparatorsContainer, separator};
}

beforeEach(() => {
  IntersectionObserverMock.instances = [];
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('ChatThreadSeparator', () => {
  it('opens the topic as an inner chat', () => {
    const {separator} = mountSeparator();

    (separator.firstElementChild as HTMLElement).click();

    expect(mocks.setInnerPeer).toHaveBeenCalledWith({
      peerId: 100,
      monoforumThreadId: undefined,
      threadId: 50
    });
  });

  it('leaves a tap to message selection, but a mouse and keyboard still open the topic', () => {
    const {separator, bubbles, floatingSeparatorsContainer} = mountSeparator();
    const action = separator.firstElementChild as HTMLElement;
    const onBubbleClick = vi.fn();
    separator.parentElement!.addEventListener('mousedown', onBubbleClick);
    bubbles.chat.selection.isSelecting = true;

    press(action, 'touch');
    expect(onBubbleClick).toHaveBeenCalledOnce();
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
    action.click();
    expect(mocks.setInnerPeer).toHaveBeenCalledOnce();
    press(action, 'mouse');
    expect(onBubbleClick).toHaveBeenCalledOnce();
    expect(mocks.setInnerPeer).toHaveBeenCalledTimes(2);
    const observer = IntersectionObserverMock.instances[0];
    observer.callback([{
      target: action,
      rootBounds: new DOMRect(0, 100, 320, 500),
      boundingClientRect: new DOMRect(0, 0, 100, 29),
      intersectionRect: new DOMRect(),
      time: 0,
      isIntersecting: false,
      intersectionRatio: 0
    }], observer);
    const floating = floatingSeparatorsContainer.querySelector('button')!;
    press(floating, 'touch');
    expect(mocks.setInnerPeer).toHaveBeenCalledTimes(2);
    floating.click();
    expect(mocks.setInnerPeer).toHaveBeenCalledTimes(3);
  });

  it('makes the inline and floating topic actions native buttons with the keyboard layer', () => {
    const {separator, floatingSeparatorsContainer} = mountSeparator();
    const action = separator.firstElementChild as HTMLElement;
    action.focus();
    expect(document.activeElement).toBe(action);
    expect(action.matches('button[type="button"]')).toBe(true);
    expect(floatingSeparatorsContainer.querySelector('button[type="button"]')).not.toBeNull();
  });

  it('uses the dynamic chat padding for both sticky thresholds and position', () => {
    const {bubbles, floatingSeparatorsContainer} = mountSeparator();
    const portal = floatingSeparatorsContainer.firstElementChild as HTMLElement;
    const floating = portal.firstElementChild as HTMLElement;

    expect(floating.style.getPropertyValue('--top')).toBe('128px');
    expect(IntersectionObserverMock.instances[0].options.rootMargin).toBe('-158px 0px 1000000px 0px');

    bubbles.separatorIntersectorRoot.setTopOffset(96);
    expect(IntersectionObserverMock.instances[1].options.rootMargin).toBe('-160px 0px 1000000px 0px');
  });
});
