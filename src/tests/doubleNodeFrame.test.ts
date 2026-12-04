/*
 * Two frames of the window a node is in. The tab gives none while it is hidden, and a Document PiP window over it goes
 * on drawing: what waits there for frames waits for that window's. In the tab they are the tab's batched frames, as
 * they were; and when the app moves to another window meanwhile (into a PiP window, out of a closing one that draws no
 * more), what waited waits for the frames of the window it went to.
 */
import {afterEach, describe, expect, test, vi} from 'vitest';
import {doubleNodeFrame, setAppWindow} from '@helpers/appWindow';
import {doubleRaf, fastRaf} from '@helpers/schedulers';
import {queueAnimationFrames} from '@/tests/helpers/animationFrames';
import {appendFrame} from '@/tests/helpers/appWindowFrame';
import settled from '@/tests/helpers/settled';

/** Draws the frames `target` was asked for so far, as its next frame would */
function drawnByHand(target: Window = window) {
  const {frames} = queueAnimationFrames(target);
  const draw = () => frames.splice(0).forEach((callback) => callback(0));
  draw.asked = () => frames.length;
  return draw;
}

/** The tab and another window (a Document PiP window), both drawn by hand, and a node in either */
function twoWindows(nodeIn: 'tab' | 'other') {
  const drawTab = drawnByHand();
  const other = appendFrame().contentWindow;
  const drawOther = drawnByHand(other);
  const node = (nodeIn === 'tab' ? document : other.document).createElement('div');
  (nodeIn === 'tab' ? document : other.document).body.append(node);
  return {drawTab, other, drawOther, node};
}

describe('doubleNodeFrame', () => {
  afterEach(() => {
    setAppWindow(window);
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  test('in the tab, the frames are the tab\'s, in one batch with its others', async() => {
    const drawTab = drawnByHand();
    const waits = [doubleRaf(), doubleNodeFrame(() => document.body), doubleRaf()];

    expect(drawTab.asked(), 'frames asked of the tab for the first of the two').toBe(1);
    drawTab();
    expect(await settled(waits[1]), 'done after one frame').toBe(false);
    drawTab();
    expect(await Promise.all(waits.map(settled)), 'done after the second frame').toEqual([true, true, true]);
  });

  test('in another window, they are that window\'s while the tab draws none', async() => {
    const {drawTab, drawOther, node} = twoWindows('other');

    const frames = doubleNodeFrame(() => node);
    drawOther();
    expect(await settled(frames), 'done after one frame of the window').toBe(false);
    drawOther();
    expect(await settled(frames), 'done after two frames of the window').toBe(true);
    expect(drawTab.asked(), 'frames asked of the tab').toBe(0);
  });

  test('the app leaving the window for the tab meanwhile, they are the tab\'s', async() => {
    const {drawTab, other, drawOther, node} = twoWindows('other');
    setAppWindow(other);

    const frames = doubleNodeFrame(() => node);
    drawOther();
    // * as the client goes back: the window first, then its DOM, in one task; the window it left draws no more
    setAppWindow(window);
    document.body.append(node);
    await Promise.resolve();

    drawTab();
    drawTab();
    expect(await settled(frames), 'done after the tab\'s two frames').toBe(true);
    drawOther();
    expect(drawTab.asked(), 'frames asked of the tab once done').toBe(0);
  });

  test('the app going into another window meanwhile, they are that window\'s while the tab draws none', async() => {
    const {drawTab, other, drawOther, node} = twoWindows('tab');

    const frames = doubleNodeFrame(() => node);
    drawTab();
    // * as the client goes into a Document PiP window, and the tab behind it is hidden before its next frame
    setAppWindow(other);
    other.document.body.append(node);
    await Promise.resolve();

    drawOther();
    drawOther();
    expect(await settled(frames), 'done after the window\'s two frames').toBe(true);
    // * the tab's frame, when it comes, ends the wait it was asked for and nothing else
    drawTab();
    expect(drawOther.asked(), 'frames asked of the window once done').toBe(0);
  });

  test('the app going into another window in the tab\'s second frame, they are that window\'s', async() => {
    const {drawTab, other, drawOther, node} = twoWindows('tab');

    const frames = doubleNodeFrame(() => node);
    drawTab();
    // * in the frame that would end the wait, after it in the tab's batch
    fastRaf(() => {
      setAppWindow(other);
      other.document.body.append(node);
    });
    drawTab();
    expect(await settled(frames), 'done with the tab\'s second frame, drawn as the app left it').toBe(false);

    drawOther();
    drawOther();
    expect(await settled(frames), 'done after the window\'s two frames').toBe(true);
  });
});
