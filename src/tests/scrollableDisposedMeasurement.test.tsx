/*
 * A scrollable let go of — destroyed, or its Solid owner disposed — while the measurement of its scroll waits is not
 * measured any more: not by the window it stood in, nor by the one the app goes to meanwhile (into a Document PiP
 * window). One that lives on is measured by them as before.
 */
import {afterEach, describe, expect, test, vi} from 'vitest';
import {render} from 'solid-js/web';
import {setAppWindow} from '@helpers/appWindow';
import {timedByHand} from '@/tests/helpers/animationFrames';
import {leaveWindows, moveAppWith, tabAndWindow} from '@/tests/helpers/appWindowFrame';
import Scrollable from '@components/scrollable';
import Scrollable2 from '@components/scrollable2';

// * measured by the timers of the element's window
vi.mock('@environment/overlayScrollSupport', () => ({IS_OVERLAY_SCROLL_SUPPORTED: () => true}));

/** A scrollable in the tab, scrolled, with what tells that its scroll was measured, and the way to let go of it */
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
