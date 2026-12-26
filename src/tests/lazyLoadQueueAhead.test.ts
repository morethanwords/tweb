// @vitest-environment ./src/tests/domEnv.ts
import {ManualIntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';

let LazyLoadQueue: typeof import('@components/lazyLoadQueue').default;

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', ManualIntersectionObserverMock);
  ({default: LazyLoadQueue} = await import('@components/lazyLoadQueue'));
});

const makeItem = () => ({div: document.createElement('div'), load: vi.fn(async() => {})});

test('loads out of sight only what it is told is near', async() => {
  const queue = new LazyLoadQueue();
  const near = makeItem(), far = makeItem();
  queue.push(near);
  queue.push(far);

  queue.setAllSeen(({div}) => div === near.div);
  await vi.waitFor(() => expect(near.load).toHaveBeenCalledOnce());
  expect(far.load).not.toHaveBeenCalled();

  queue.setAllSeen();
  await vi.waitFor(() => expect(far.load).toHaveBeenCalledOnce());
  expect(near.load).toHaveBeenCalledOnce();
});

test('does not load ahead for an owner that is gone', async() => {
  const queue = new LazyLoadQueue();
  const owner = getMiddleware();
  const gone = {...makeItem(), middleware: owner.get()}, kept = makeItem();
  queue.push(gone);
  queue.push(kept);
  owner.destroy();

  queue.setAllSeen();
  await vi.waitFor(() => expect(kept.load).toHaveBeenCalledOnce());
  expect(gone.load).not.toHaveBeenCalled();
});

test('a video is still loaded in sight when its poster, on the same element, was loaded ahead', async() => {
  const queue = new LazyLoadQueue();
  const div = document.createElement('div');
  const poster = {...makeItem(), div}, video = {...makeItem(), div, heavy: true};
  queue.push(poster);
  queue.push(video);

  queue.setAllSeen(({heavy}) => !heavy);
  await vi.waitFor(() => expect(poster.load).toHaveBeenCalledOnce());
  await pause(0);
  expect(video.load).not.toHaveBeenCalled();

  const [observer] = ManualIntersectionObserverMock.instances.slice(-1);
  expect(observer.targets.has(div)).toBe(true);
  observer.trigger(div, true);
  await vi.waitFor(() => expect(video.load).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(observer.targets.has(div)).toBe(false));
});
