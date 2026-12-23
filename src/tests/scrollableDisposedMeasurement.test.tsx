import {afterEach, describe, expect, test, vi} from 'vitest';
import {render} from 'solid-js/web';
import {setAppWindow} from '@helpers/appWindow';
import {timedByHand} from '@/tests/helpers/animationFrames';
import {leaveWindows, moveAppWith, tabAndWindow} from '@/tests/helpers/appWindowFrame';
import Scrollable from '@components/scrollable';
import Scrollable2 from '@components/scrollable2';

vi.mock('@environment/overlayScrollSupport', () => ({IS_OVERLAY_SCROLL_SUPPORTED: () => true}));

type Made = {element: HTMLElement, measured: () => boolean, letGo: () => void};

const KINDS: Array<[string, (node: HTMLElement) => Made]> = [
  ['a scrollable', (node) => {
    const scrollable = new Scrollable(node);
    scrollable.onScrolledBottom = () => {};
    const updateThumb = vi.spyOn(scrollable, 'updateThumb');
    return {element: scrollable.container, measured: () => updateThumb.mock.calls.length > 0, letGo: () => scrollable.destroy()};
  }],
  ['a Solid scrollable', (node) => {
    const onScroll = vi.fn();
    const dispose = render(() => <Scrollable2 onScroll={onScroll}>{'text'}</Scrollable2>, node);
    return {element: node.querySelector('.scrollable'), measured: () => onScroll.mock.calls.length > 0, letGo: dispose};
  }]
];

describe.each(KINDS)('%s, scrolled', (_, make) => {
  afterEach(leaveWindows);

  test('is measured while it lives, also by the window the app goes to', async() => {
    const {windows, run, node} = tabAndWindow('tab', timedByHand);
    const {element, measured} = make(node);

    element.dispatchEvent(new Event('scroll'));
    moveAppWith(node, windows.other);
    await Promise.resolve();
    run.other();
    expect(measured(), 'measured by the window it went to').toBe(true);
  });

  test('let go of before its measurement, is not measured there or by the window the app goes to', async() => {
    const {windows, run, node} = tabAndWindow('tab', timedByHand);
    const {element, measured, letGo} = make(node);

    element.dispatchEvent(new Event('scroll'));
    letGo();
    setAppWindow(windows.other);
    await Promise.resolve();
    run.other();
    run.tab();
    expect(measured()).toBe(false);
  });
});
