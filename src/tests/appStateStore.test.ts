import setDeepProperty from '@helpers/object/setDeepProperty';

const worker = vi.hoisted(() => ({state: {} as Record<string, any>}));
vi.mock('@lib/rootScope', () => ({
  default: {
    managers: {
      appStateManager: {setByKey: async(key: string, value: any) => setDeepProperty(worker.state, key, value)}
    }
  }
}));

import {setAppState, setAppStateSilent} from '@stores/appState';

test('a change to one entry of a map is kept beside what another tab changed in it meanwhile', async() => {
  worker.state = {aiSendStyles: {'1:42': 'kept by another tab'}};
  setAppStateSilent('aiSendStyles', {});

  await setAppState('aiSendStyles', '1:77', 'kept here');

  expect(worker.state.aiSendStyles).toEqual({'1:42': 'kept by another tab', '1:77': 'kept here'});
});

test('a whole key is set whole', async() => {
  worker.state = {confirmedWebViews: [1]};
  setAppStateSilent('confirmedWebViews', [1]);

  await setAppState('confirmedWebViews', [1, 2]);

  expect(worker.state.confirmedWebViews).toEqual([1, 2]);
});
