import type {State} from '@config/state';

/**
 * Whether what is kept of a slot belongs to someone other than who is signed in to it now (`userId`, none if nobody is):
 * Web A signs accounts in and out of the same slots, and knows nothing of what is kept of them here. A state from before
 * its user was kept can only be told by being signed in
 */
export default function isStateOfAnotherUser(state: Pick<State, 'userId' | 'authState'>, userId: UserId) {
  const wasSignedIn = state.authState?._ === 'authStateSignedIn';
  return state.userId === undefined ? !userId && wasSignedIn : state.userId !== userId;
}
