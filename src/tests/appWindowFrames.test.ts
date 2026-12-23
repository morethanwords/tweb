import {afterEach, describe, expect, test, vi} from 'vitest';
import {setAppWindow} from '@helpers/appWindow';
import {appFrame, doubleRaf, fastRaf, fastRafConventional} from '@helpers/schedulers';
import {leaveWindows, tabAndWindow} from '@/tests/helpers/appWindowFrame';
import settled from '@/tests/helpers/settled';

function batches() {
  const {windows, run: draw} = tabAndWindow();
  const drawn: string[] = [];
  const ask = () => {
    fastRaf(() => drawn.push('fastRaf'));
    fastRafConventional(() => drawn.push('fastRafConventional'));
  };
  return {windows, draw, drawn, ask};
}

describe('the app\'s own frames', () => {
  afterEach(leaveWindows);

  test('in the tab, the tab draws them, a batch in one frame', () => {
    const {draw, drawn, ask} = batches();

    ask();
    fastRaf(() => drawn.push('fastRaf'));
    expect(draw.tab.asked(), 'frames asked of the tab').toBe(2);
    draw.tab();
    expect(drawn).toEqual(['fastRaf', 'fastRaf', 'fastRafConventional']);
    expect(draw.other.asked(), 'frames asked of the other window').toBe(0);
  });

  test('with the app in another window, that window draws them while the tab draws none', async() => {
    const {windows, draw, drawn, ask} = batches();
    setAppWindow(windows.other);

    ask();
    const frames = doubleRaf();
    draw.other();
    expect(drawn).toEqual(['fastRaf', 'fastRafConventional']);
    expect(await settled(frames), 'done after one frame of the window').toBe(false);
    draw.other();
    expect(await settled(frames), 'done after two frames of the window').toBe(true);
    expect(draw.tab.asked(), 'frames asked of the tab').toBe(0);
  });

  test.each([
    ['going into another window', 'tab', 'other'],
    ['leaving a window for the tab', 'other', 'tab']
  ] as const)('the app %s while they wait, the window it went to draws them, once', (_, from, to) => {
    const {windows, draw, drawn, ask} = batches();
    setAppWindow(windows[from]);
    const frame = vi.fn();
    appFrame(frame);
    ask();

    setAppWindow(windows[to]);
    expect(draw[from].asked(), 'frames left asked of the window the app has left').toBe(0);
    draw[to]();
    expect(drawn, 'drawn by the window the app went to').toEqual(['fastRaf', 'fastRafConventional']);
    expect(frame, 'a frame of its own, drawn by that window').toHaveBeenCalledOnce();
    draw[from]();
    expect(drawn, 'drawn after a frame of the window left too').toEqual(['fastRaf', 'fastRafConventional']);
    expect(frame).toHaveBeenCalledOnce();
  });

  test('the app going into another window in a frame of the tab, what that frame asks for is the window\'s', async() => {
    const {windows, draw} = batches();

    const frames = doubleRaf();
    fastRaf(() => setAppWindow(windows.other));
    draw.tab();
    draw.tab();
    expect(await settled(frames), 'done after a frame of the tab the app has left').toBe(false);
    draw.other();
    expect(await settled(frames), 'done after the window\'s frame').toBe(true);
  });

  test('a frame of its own called off is not drawn, wherever the app goes meanwhile', () => {
    const {windows, draw} = batches();
    const frame = vi.fn();

    appFrame(frame)();
    const callOff = appFrame(frame);
    setAppWindow(windows.other);
    callOff();
    draw.other();
    draw.tab();
    expect(frame).not.toHaveBeenCalled();
  });
});
