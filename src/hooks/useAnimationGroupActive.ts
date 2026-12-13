import {Accessor, createEffect, onCleanup} from 'solid-js';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';

export default function useAnimationGroupActive(group: AnimationItemGroup, active: Accessor<boolean>, root: Accessor<Node | undefined>) {
  createEffect(() => {
    if(active()) {
      animationIntersector.refreshGroup(group);
      return;
    }

    const element = root();
    if(element) onCleanup(animationIntersector.holdUnder(element));
    animationIntersector.checkAnimations(true, group);
  });
}
