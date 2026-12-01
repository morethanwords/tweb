vi.mock('@components/searchGroup', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/searchGroup')>(),
  createSearchGroup: () => ({setActive() {}, needShowMoreButton() {}, container: document.createElement('div')})
}));

import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import rootScope from '@lib/rootScope';

// the methods are private and need a whole search page around them: they run on a stand-in of it
let proto: any;

beforeAll(async() => {
  // the app graph fetches a few files as it loads
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  stubBrowserGlobals();
  proto = (await import('@components/appSearchSuper')).default.prototype;
}, 60_000);

describe('AppSearchSuper stale loads', () => {
  test('an answer of a query that is over does not write the counter of the next one', async() => {
    const helper = getMiddleware();
    const setCounter = vi.fn();
    const self: any = {
      managers: {
        appMessagesManager: {
          getHistory: vi.fn(async() => {
            helper.clean();
            return {history: [], messages: [], count: 42, isEnd: {top: true}, nextRate: 0};
          })
        }
      },
      searchContext: {query: 'q', peerId: undefined},
      historyStorage: {},
      loadPromises: {},
      counters: {},
      nextRates: {},
      loaded: {},
      usedFromHistory: {},
      setCounter,
      refiller: {schedule: vi.fn()},
      loadChats: vi.fn(() => Promise.resolve())
    };

    await proto.loadType.call(self, {
      mediaTab: {type: 'media', inputFilter: 'inputMessagesFilterPhotos'},
      justLoad: false,
      loadCount: 30,
      middleware: helper.get(),
      side: 'bottom'
    });

    expect(setCounter).not.toHaveBeenCalled();
  });
});
