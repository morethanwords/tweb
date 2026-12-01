import EventListenerBase from '@helpers/eventListenerBase';

/**
 * The tab's rootScope as the stories store meets it: its events, and the managers it asks at once - no stealth mode, no
 * list positions, the server's clock the device's - with `managers` laid over them. For `vi.mock('@lib/rootScope')`
 */
export default function makeStoriesRootScope(managers: {[name: string]: object} = {}) {
  const rootScope: any = new EventListenerBase();
  rootScope.managers = {
    ...managers,
    appStoriesManager: {
      getStealthMode: () => Promise.resolve({_: 'storiesStealthMode'}),
      getListPositions: () => Promise.resolve({}),
      ...managers.appStoriesManager
    },
    timeManager: {getServerTimeOffset: () => Promise.resolve(0), ...managers.timeManager}
  };

  return rootScope;
}
