import {Accessor, createEffect, onCleanup} from 'solid-js';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';

/**
 * Lets a group's animations play only while `active`: for what stays mounted out of sight (hidden with `visibility`,
 * covered by something else), which the intersection observer still counts as on screen. Meanwhile what is under `root`
 * is held (`holdUnder`): nothing plays there, what loads or comes into the viewport since included, and what already
 * plays is paused; a player whose element leaves the document is reclaimed as any other. Once active again, the group
 * is observed anew, which is what resumes a player paused by hand.
 */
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
