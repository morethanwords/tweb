import {beforeEach, describe, expect, it, vi, type Mock} from 'vitest';

import VisibilityIntersector, {type OnVisibilityChange} from '@components/visibilityIntersector';
import {ManualIntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

let onChange: Mock<OnVisibilityChange>;
let intersector: VisibilityIntersector;

const deliver = (entries: Partial<IntersectionObserverEntry>[]) => ManualIntersectionObserverMock.deliver(entries);

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', ManualIntersectionObserverMock);
  onChange = vi.fn<OnVisibilityChange>();
  intersector = new VisibilityIntersector(onChange);
});

describe('VisibilityIntersector', () => {
  it('ignores a queued entry of a target that was unobserved meanwhile', () => {
    const target = document.createElement('div');
    intersector.observe(target);
    intersector.unobserve(target);

    // * the observer had queued the entry before unobserve() ran
    deliver([{target, isIntersecting: true}]);

    expect(onChange).not.toHaveBeenCalled();
    expect(intersector.isVisible(target)).toBe(false);
    expect(intersector.getVisible()).toEqual([]);
  });

  it('still reports the changes of observed targets', () => {
    const stale = document.createElement('div');
    const live = document.createElement('div');
    intersector.observe(stale);
    intersector.observe(live);
    intersector.unobserve(stale);

    deliver([{target: stale, isIntersecting: true}, {target: live, isIntersecting: true}]);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].target).toBe(live);
    expect(intersector.getVisible()).toEqual([live]);
  });
});
