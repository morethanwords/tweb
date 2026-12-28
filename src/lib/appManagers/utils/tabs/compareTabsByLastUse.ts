import type {TabState} from '@lib/apiManagerProxy';

/** The tab in use goes first (its `idleStartTime` is 0), then the one left last; the order is the same in every tab */
export default function compareTabsByLastUse(a: TabState, b: TabState) {
  const leftA = a.idleStartTime || Infinity;
  const leftB = b.idleStartTime || Infinity;
  return leftA === leftB ? a.id - b.id : leftB - leftA;
}
