import VisibilityIntersector, {OnVisibilityChangeItem} from '@components/visibilityIntersector';
import findAndSpliceAll from '@helpers/array/findAndSpliceAll';
import findAndSplice from '@helpers/array/findAndSplice';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import LazyLoadQueueIntersector, {LazyLoadElement} from '@components/lazyLoadQueueIntersector';
import useHeavyAnimationCheck, {getHeavyAnimationPromise} from '@hooks/useHeavyAnimationCheck';
import WeakRefSet from '@helpers/weakRefSet';

// ONE subscription for every queue: per-queue handlers captured `this`, and through it every queued element, for the tab's lifetime. The registry is weak, so an abandoned queue is collectable
const heavyAnimationQueues = new WeakRefSet<LazyLoadQueue>();
let subscribedToHeavyAnimation = false;

const subscribeToHeavyAnimation = () => {
  if(subscribedToHeavyAnimation) {
    return;
  }

  subscribedToHeavyAnimation = true;
  useHeavyAnimationCheck(
    () => heavyAnimationQueues.forEachLive((queue) => queue.lock()),
    () => heavyAnimationQueues.forEachLive((queue) => queue.unlockAndRefresh())
  );
};

export default class LazyLoadQueue extends LazyLoadQueueIntersector {
  constructor(parallelLimit?: number, ignoreHeavyAnimation?: boolean) {
    super(parallelLimit);

    this.intersector = new VisibilityIntersector(this.onVisibilityChange);

    if(!ignoreHeavyAnimation) {
      heavyAnimationQueues.track(this);
      subscribeToHeavyAnimation();

      // the shared subscription cannot fire handleAnimationStart for a queue born mid-animation: lock here
      if(!getHeavyAnimationPromise().isFulfilled) {
        this.lock();
      }
    }
  }

  private onVisibilityChange = ({target, visible}: OnVisibilityChangeItem) => {
    findAndSpliceAll(this.queue, (i) => i.div === target).forEach((item) => {
      if(visible) {
        item.wasSeen = true;
      }

      item.visible = visible;
      const index = this.queue.findIndex((item) => !item.visible);
      this.queue.splice(Math.max(0, index), 0, item);
    });

    this.setProcessQueueTimeout();
  };

  protected getItem() {
    return findAndSplice(this.queue, (item) => !!item.wasSeen);
  }

  public async processItem(item: LazyLoadElement) {
    await super.processItem(item);
    // a video waits on the same element as its poster, which can be loaded long before it
    if(!this.queue.some(({div}) => div === item.div)) this.intersector.unobserve(item.div);
  }

  protected addElement(method: 'push' | 'unshift', el: LazyLoadElement) {
    const inserted = super.addElement(method, el);

    if(!inserted) return false;

    this.observe(el);
    el.wasSeen ??= false;

    return true;
  }

  /** What is known to be on screen before it is mounted, whatever locks the queue; what is over the limit stays in it */
  public loadNow(filter: (item: LazyLoadElement) => boolean) {
    this.purgeDead();
    for(const item of this.queue.filter(filter)) {
      if(this.inProcess.size >= this.parallelLimit) break;
      indexOfAndSplice(this.queue, item);
      this.processItem(item);
    }
  }

  public setAllSeen(filter?: (item: LazyLoadElement) => boolean) {
    this.queue.forEach((item) => {
      item.wasSeen ||= !filter || filter(item);
    });

    this.setProcessQueueTimeout();
  }
}
