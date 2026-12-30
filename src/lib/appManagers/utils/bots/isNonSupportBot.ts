import type {User} from '@layer';

export default function isNonSupportBot(user: User) {
  return user?._ === 'user' && !!user.pFlags.bot && !user.pFlags.support;
}
