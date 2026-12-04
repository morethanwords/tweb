/*
 * A scroll is measured once at a time, in a frame of the window its element is in — or, where the scrollbar overlays the
 * content, by that window's timers: a Document PiP window the app is in draws and runs its timers while the tab under it
 * is hidden, and a hidden tab draws none. An element not put in yet is measured where the app is. The element moving to
 * another window while the measurement waits, it is asked of that one, and what was asked of the window left is called
 * off; a measurement called off never runs.
 */
import {afterEach, describe, expect, test, vi} from 'vitest';
import {setAppWindow} from '@helpers/appWindow';
import createScrollMeasurement from '@helpers/dom/createScrollMeasurement';
import {drawnByHand, timedByHand} from '@/tests/helpers/animationFrames';
import {leaveWindows, moveAppWith, tabAndWindow} from '@/tests/helpers/appWindowFrame';

const overlayScroll = vi.hoisted(() => ({supported: false}));
vi.mock('@environment/overlayScrollSupport', () => ({IS_OVERLAY_SCROLL_SUPPORTED: () => overlayScroll.supported}));

describe.each([
  ['a scrollbar of the app\'s own, in a frame', false],
  ['a scrollbar over the content, by the timers', true]
])('a scroll measured: %s', (_, overlay) => {
  // * one a test left waiting would go on following the app's window into the next test
  const measurements: ReturnType<typeof createScrollMeasurement>[] = [];

  /** The tab and another window of the app, run by hand, an element in either, and a measurement of its scroll */
  function measured(elementIn: 'tab' | 'other') {
    overlayScroll.supported = overlay;
    const {windows, run, node} = tabAndWindow(elementIn, overlay ? timedByHand : drawnByHand);
    if(elementIn === 'other') setAppWindow(windows.other);
    const measurement = createScrollMeasurement(() => node);
    measurements.push(measurement);
    const callback = vi.fn();
    return {windows, run, node, measurement, callback};
  }

  afterEach(() => {
    measurements.splice(0).forEach((measurement) => measurement.cancel());
    leaveWindows();
  });

  test('in the tab, the tab measures it, once however often it is asked', () => {
    const {run, measurement, callback} = measured('tab');

    measurement.schedule(callback);
    measurement.schedule(callback);
    expect(run.tab.asked(), 'asked of the tab').toBe(1);
    run.tab();
    expect(callback).toHaveBeenCalledOnce();
    expect(measurement.cancel(), 'one left to call off').toBe(false);
    expect(run.other.asked(), 'asked of the other window').toBe(0);
  });

  test.each([
    ['in another window', true],
    // * made by the tab's document, as the app's elements are, and not put in anywhere yet
    ['not put in yet while the app is in another window', false]
  ])('%s, the window the app is in measures it while the tab runs nothing', (_, putIn) => {
    const {windows, run, node, measurement, callback} = measured(putIn ? 'other' : 'tab');
    if(!putIn) {
      node.remove();
      setAppWindow(windows.other);
    }

    measurement.schedule(callback);
    run.other();
    expect(callback).toHaveBeenCalledOnce();
    expect(run.tab.asked(), 'asked of the tab').toBe(0);
  });

  test.each([
    // * as the client goes into a Document PiP window: the window first, then its DOM, in one task
    ['going into another window', 'tab', 'other'],
    // * as the client goes back from a window that runs no more
    ['going back to the tab', 'other', 'tab']
  ] as const)('the element %s while it waits, the window it went to measures it, once', async(_, from, to) => {
    const {windows, run, node, measurement, callback} = measured(from);

    measurement.schedule(callback);
    moveAppWith(node, windows[to]);
    await Promise.resolve();

    expect(run[from].asked(), 'left asked of the window the element has left').toBe(0);
    run[to]();
    expect(callback, 'measured by the window it went to').toHaveBeenCalledOnce();
    run[from]();
    expect(callback, 'measured after the window left runs too').toHaveBeenCalledOnce();
  });

  test('called off, it is not measured, whatever window it would have been asked of', async() => {
    const {windows, run, node, measurement, callback} = measured('tab');

    measurement.schedule(callback);
    measurement.cancel();
    run.tab();

    measurement.schedule(callback);
    moveAppWith(node, windows.other);
    measurement.cancel();
    await Promise.resolve();
    run.other();
    run.tab();
    expect(callback).not.toHaveBeenCalled();
    expect(measurement.cancel(), 'one left to call off').toBe(false);
  });
});
