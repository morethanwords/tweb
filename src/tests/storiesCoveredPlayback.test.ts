vi.mock('@lib/rootScope', async() => ({default: (await import('@/tests/helpers/storiesRootScope')).default()}));

import {createRoot} from 'solid-js';
import '@helpers/peerIdPolyfill';
import {createStoriesStore, StoriesContextValue} from '@components/stories/store';

const createViewer = () => createRoot((dispose) => {
  const story = {_: 'storyItem', id: 1, date: 1, pFlags: {}} as any;
  const store: StoriesContextValue = createStoriesStore({peers: [{peerId: 1 as PeerId, stories: [story], index: 0, count: 1} as any], manualLoad: true});
  store[1].viewerReady(true);
  return {store, dispose};
});

describe('a story under what covers the viewer', () => {
  it('holds still under it, and plays on once it is gone', () => {
    const {store: [state, actions], dispose} = createViewer();
    actions.play();
    actions.setCovered(true);
    expect(state.paused).toBe(true);

    actions.setCovered(false);
    expect(state.paused).toBe(false);
    dispose();
  });

  it('keeps a play asked for under it till it is gone: one popup closing as the next opens', () => {
    const {store: [state, actions], dispose} = createViewer();
    // * paused by the action that opened the first popup, which plays it on as that popup closes
    actions.pause();
    actions.setCovered(true);
    actions.play();
    expect(state.paused).toBe(true);

    actions.setCovered(false);
    expect(state.paused).toBe(false);
    dispose();
  });

  it('stays paused after it when nothing asked to play, or a pause came last', () => {
    const {store: [state, actions], dispose} = createViewer();
    actions.pause();
    actions.setCovered(true);
    actions.setCovered(false);
    expect(state.paused).toBe(true);

    actions.setCovered(true);
    actions.play();
    actions.pause();
    actions.setCovered(false);
    expect(state.paused).toBe(true);
    dispose();
  });

  it('takes the duration a play under it brings', () => {
    const {store: [state, actions], dispose} = createViewer();
    actions.setCovered(true);
    actions.play(12e3);
    expect(state.storyDuration).toBe(12e3);
    actions.setCovered(false);
    expect(state).toMatchObject({paused: false, storyDuration: 12e3});
    dispose();
  });
});

describe('the time a story has gone', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('follows the clock again once the story plays on after a pause', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1e6);
    const {store: [state, actions], dispose} = createViewer();
    actions.play(5500);
    actions.restart();
    vi.advanceTimersByTime(2e3);
    actions.pause();
    expect(state.elapsedTime).toBe(2e3);

    vi.advanceTimersByTime(5e3);
    actions.play();
    vi.advanceTimersByTime(1e3);
    expect(state.elapsedTime).toBe(3e3);
    dispose();
  });
});
