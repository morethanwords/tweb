import {createRoot, createSignal} from 'solid-js';
import {createListTransition} from '@vendor/createListTransition';

describe('createListTransition', () => {
  test('one added back on its way out stays once its leaving has ended', () => createRoot((dispose) => {
    const item = {};
    const [source, setSource] = createSignal<object[]>([item]);
    const leavings: (() => void)[] = [];
    const list = createListTransition(source, {
      exitMethod: 'keep-index',
      onChange: ({removed, finishRemoved}) => {
        if(removed.length) leavings.push(() => finishRemoved(removed));
      }
    });

    setSource([]);
    expect(list()).toEqual([item]);
    setSource([item]);
    leavings.shift()!();
    expect(list()).toEqual([item]);

    setSource([]);
    leavings.shift()!();
    expect(list()).toEqual([]);
    dispose();
  }));
});
