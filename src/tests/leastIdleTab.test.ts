// @vitest-environment ./src/tests/domEnv.ts
import type {TabState} from '@lib/apiManagerProxy';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

let apiManagerProxy: typeof import('@lib/apiManagerProxy')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  ({default: apiManagerProxy} = await import('@lib/apiManagerProxy'));
}, 120_000);

const tab = (id: number, idleStartTime: number, accountNumber = 1) => ({id, idleStartTime, accountNumber, chatPeerIds: []}) as TabState;
// * the tabs that answer that they are the one, each asked in its turn as every one of them hears the same event
const chosen = (tabs: TabState[]) => tabs.filter((tabState) => {
  return apiManagerProxy.isLeastIdleTab.call({tabState, allTabStates: tabs});
}).map(({id}) => id);

test.each([
  ['the one in use', [tab(1, 1000), tab(2, 0), tab(3, 2000)], [2]],
  ['with all idle, the one left last', [tab(1, 1000), tab(2, 3000), tab(3, 2000)], [2]],
  ['two in use at once, one of them', [tab(1, 1000), tab(2, 0), tab(3, 0)], [2]],
  ['with all left at the same moment, one of them', [tab(1, 3000), tab(2, 3000)], [1]],
  ['one of each account', [tab(1, 1000), tab(2, 0, 2), tab(3, 2000)], [2, 3]],
  ['the only one', [tab(1, 1000)], [1]]
])('what every tab hears of sounds in %s', (_, tabs, expected) => {
  expect(chosen(tabs)).toEqual(expected);
});
