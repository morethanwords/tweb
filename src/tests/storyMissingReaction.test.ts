// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
// importing the viewer brings in modules that fetch their assets and look at the screen at once
vi.hoisted(() => {
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  window.matchMedia = () => ({matches: false, addEventListener: () => {}, addListener: () => {}}) as any;
});

import {createEffect, createRoot} from 'solid-js';
import type {JSX} from 'solid-js';
import pause from '@helpers/schedulers/pause';
import createUnifiedSignal from '@helpers/solid/createUnifiedSignal';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import type {Reaction} from '@layer';
import {renderStoryReaction} from '@components/stories/viewer';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';
import {custom, like} from '@/tests/helpers/reactions';

// As the story draws its own reaction: from an effect. It is shown once none of its parts is null.
async function draw(reaction: Reaction) {
  const uReaction = createUnifiedSignal<JSX.Element>();
  let runs = 0;
  const dispose = createRoot((dispose) => {
    createEffect(() => {
      if(++runs > 10) return;
      renderStoryReaction({reaction, uReaction, div: document.createElement('div'), size: 26, play: false});
    });
    return dispose;
  });
  await pause(50);
  dispose();
  return {reaction: uReaction(), runs};
}

describe('A story whose reaction has no picture', () => {
  it.each([
    ['at hand', () => []],
    ['still a promise', () => Promise.resolve([])]
  ])('is shown when the emoji is not among the reactions, the list %s', async(_, list) => {
    vi.spyOn(apiManagerProxy, 'getAvailableReactions').mockImplementation(list);
    expect(await draw(like)).toEqual({reaction: undefined, runs: 1});
  });

  it('is shown when the list of reactions is refused', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(apiManagerProxy, 'getAvailableReactions').mockRejectedValue({type: 'FLOOD_WAIT_10'});
    expect(await draw(like)).toEqual({reaction: undefined, runs: 1});
  });

  it('is shown while the custom emoji is on its way', async() => {
    rootScope.managers = {appEmojiManager: {getCustomEmojiDocument: () => new Promise(() => {})}} as any;
    expect(await draw(custom('1'))).toEqual({reaction: undefined, runs: 1});
  });

  it('is shown when the custom emoji is gone', async() => {
    rootScope.managers = makeAnsweringManagers() as any;
    expect(await draw(custom('1'))).toEqual({reaction: undefined, runs: 1});
  });
});
