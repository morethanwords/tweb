// @vitest-environment ./src/tests/domEnv.ts
// modules it brings in fetch their assets at once
vi.hoisted(() => vi.stubGlobal('fetch', () => new Promise(() => {})));

import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({tab: undefined as any}));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({usePromiseCollector: () => ({collect: () => {}})}));
vi.mock('@components/buttonMenuToggle', () => ({default: () => document.createElement('div')}));
vi.mock('@components/popups/deleteMessages', () => ({default: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/avatarNew', () => ({AvatarNewTsx: (): any => null}));
vi.mock('@components/peerTitleTsx', () => ({PeerTitleTsx: (): any => null}));

import Calls from '@components/sidebarLeft/tabs/calls';

// * far more than one, and still an end to a loop that has none
const MAX_REQUESTS = 5;

function openTab(getHistory: () => Promise<any>) {
  const request = vi.fn(getHistory);
  const scrollable = {
    onScrolledBottom: null as (() => void) | null,
    // a list that does not fill the screen is always at its bottom
    checkForTriggers: () => {
      if(request.mock.calls.length < MAX_REQUESTS) scrollable.onScrolledBottom?.();
    }
  };
  mocks.tab = {
    managers: {
      appMessagesManager: {getHistory: request},
      appGroupCallsManager: {getActiveGroupCalls: async(): Promise<any[]> => []}
    },
    container: document.createElement('div'),
    header: document.createElement('div'),
    listenerSetter: {add: () => () => {}},
    scrollable,
    shown: new Promise(() => {})
  };
  const dispose = render(() => <Calls />, document.createElement('div'));
  return {request, scrollable, dispose};
}

const settle = () => pause(20);

test('a refused call log is asked again by a scroll only', async() => {
  const {request, scrollable, dispose} = openTab(() => Promise.reject({type: 'INTERNAL'}));
  await settle();
  expect(request).toHaveBeenCalledTimes(1);

  scrollable.onScrolledBottom!();
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
  dispose();
});

test('a page that does not fill the screen brings the next one by itself', async() => {
  const page = Array.from({length: 100}, (_, idx) => ({_: 'message', mid: 1000 - idx}));
  const pages = [page, []];
  const {request, dispose} = openTab(async() => ({messages: pages.shift()}));
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
  dispose();
});
