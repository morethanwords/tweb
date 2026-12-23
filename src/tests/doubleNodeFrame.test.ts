import {afterEach, describe, expect, test} from 'vitest';
import {doubleNodeFrame, setAppWindow} from '@helpers/appWindow';
import {doubleRaf, fastRaf} from '@helpers/schedulers';
import {drawnByHand} from '@/tests/helpers/animationFrames';
import {leaveWindows, moveAppWith, tabAndWindow} from '@/tests/helpers/appWindowFrame';
import settled from '@/tests/helpers/settled';

describe('doubleNodeFrame', () => {
  afterEach(leaveWindows);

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
    const {run: {tab: drawTab, other: drawOther}, node} = tabAndWindow('other');

    const frames = doubleNodeFrame(() => node);
    drawOther();
    expect(await settled(frames), 'done after one frame of the window').toBe(false);
    drawOther();
    expect(await settled(frames), 'done after two frames of the window').toBe(true);
    expect(drawTab.asked(), 'frames asked of the tab').toBe(0);
  });

  test('the app leaving the window for the tab meanwhile, they are the tab\'s', async() => {
    const {run: {tab: drawTab, other: drawOther}, windows: {other}, node} = tabAndWindow('other');
    setAppWindow(other);

    const frames = doubleNodeFrame(() => node);
    drawOther();
    moveAppWith(node, window);
    await Promise.resolve();

    drawTab();
    drawTab();
    expect(await settled(frames), 'done after the tab\'s two frames').toBe(true);
    drawOther();
    expect(drawTab.asked(), 'frames asked of the tab once done').toBe(0);
  });

  test('the app going into another window meanwhile, they are that window\'s while the tab draws none', async() => {
    const {run: {tab: drawTab, other: drawOther}, windows: {other}, node} = tabAndWindow('tab');

    const frames = doubleNodeFrame(() => node);
    drawTab();
    moveAppWith(node, other);
    await Promise.resolve();

    drawOther();
    drawOther();
    expect(await settled(frames), 'done after the window\'s two frames').toBe(true);
    drawTab();
    expect(drawOther.asked(), 'frames asked of the window once done').toBe(0);
  });

  test('the app going into another window in the tab\'s second frame, they are that window\'s', async() => {
    const {run: {tab: drawTab, other: drawOther}, windows: {other}, node} = tabAndWindow('tab');

    const frames = doubleNodeFrame(() => node);
    drawTab();
    fastRaf(() => {
      moveAppWith(node, other);
    });
    drawTab();
    expect(await settled(frames), 'done with the tab\'s second frame, drawn as the app left it').toBe(false);

    drawOther();
    drawOther();
    expect(await settled(frames), 'done after the window\'s two frames').toBe(true);
  });

  test('a node left in the tab while the app is in another window waits for the tab\'s frames', async() => {
    const {run: {tab: drawTab, other: drawOther}, windows: {other}, node} = tabAndWindow('tab');
    setAppWindow(other);

    const frames = doubleNodeFrame(() => node);
    drawOther();
    drawOther();
    expect(await settled(frames), 'done after two frames of the window the app is in').toBe(false);
    drawTab();
    drawTab();
    expect(await settled(frames), 'done after the tab\'s two frames').toBe(true);
  });
});
