import {User} from '@layer';
import removeAccents from '@helpers/string/removeAccents';
import getUserStatusForSort from '@appManagers/utils/users/getUserStatusForSort';

export type ContactsSortMode = 'online' | 'name';

export const NON_LETTER_SECTION = '#';

const LETTER_REGEXP = /\p{L}/u;

export function getUserSortName(user: User.user) {
  const firstName = user.first_name || '';
  const lastName = user.last_name || '';
  if(!firstName.trim()) {
    return lastName;
  }

  return lastName ? firstName + ' ' + lastName : firstName;
}

/** Keys are compared by code unit, never by locale (tdesktop's `QString::compare`) */
export function getNameSortKey(name: string) {
  return removeAccents(name).toLowerCase();
}

export function getNameSortSection(key: string) {
  // Match Desktop's QChar check by using one UTF-16 code unit. A leading surrogate pair falls under #.
  const first = key[0];
  if(!first || !LETTER_REGEXP.test(first)) {
    return NON_LETTER_SECTION;
  }

  // a single unit stays a single unit, as it does for `QChar::toUpper` (no 'ß' turning into 'SS')
  const upper = first.toUpperCase();
  return upper.length === 1 ? upper : first;
}

function compareKeys(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** By name it is tdesktop's order, except that names with no leading letter share one `#` section at the end, as in Android; ties by last seen keep the alphabetical order (stable sort) */
export default function sortContacts(
  peerIds: PeerId[],
  mode: ContactsSortMode,
  getUser: (userId: UserId) => User.user
): {peerIds: PeerId[], sections?: string[]} {
  const keys: Map<PeerId, string> = new Map();
  for(const peerId of peerIds) {
    const user = getUser(peerId.toUserId());
    keys.set(peerId, getNameSortKey(user ? getUserSortName(user) : ''));
  }

  const byName = peerIds.slice().sort((a, b) => compareKeys(keys.get(a), keys.get(b)));
  if(mode === 'name') {
    const lettered: PeerId[] = [], sections: string[] = [], nonLettered: PeerId[] = [];
    for(const peerId of byName) {
      const section = getNameSortSection(keys.get(peerId));
      if(section === NON_LETTER_SECTION) {
        nonLettered.push(peerId);
      } else {
        lettered.push(peerId);
        sections.push(section);
      }
    }

    return {
      peerIds: lettered.concat(nonLettered),
      sections: sections.concat(nonLettered.map(() => NON_LETTER_SECTION))
    };
  }

  const statuses: Map<PeerId, number> = new Map();
  for(const peerId of peerIds) {
    statuses.set(peerId, getUserStatusForSort(getUser(peerId.toUserId())?.status));
  }

  return {
    peerIds: byName.sort((a, b) => statuses.get(b) - statuses.get(a))
  };
}
