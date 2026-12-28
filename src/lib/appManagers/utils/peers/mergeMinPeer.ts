import setBooleanFlag from '@helpers/object/setBooleanFlag';
import type {Chat, ChatPhoto, User} from '@layer';

type MinPeer = User.user | Chat.channel;

const BADGES = ['premium', 'verified', 'scam', 'fake'] as const;

/**
 * What a `min` peer says of one already known: how it looks to everybody. The rest of it is cut or may be wrong (the
 * access hash, rights, a person's usernames, a name and a photo set for the viewer alone), so the known values stay.
 */
export default function mergeMinPeer<T extends MinPeer>(known: T, min: T): T {
  const merged: T = {
    ...known,
    pFlags: {...known.pFlags},
    emoji_status: min.emoji_status,
    color: min.color,
    profile_color: min.profile_color,
    bot_verification_icon: min.bot_verification_icon
  };

  const flags = merged.pFlags as User.user['pFlags'];
  const minFlags = min.pFlags as User.user['pFlags'];
  for(const badge of BADGES) {
    setBooleanFlag(flags, badge, !!minFlags[badge]);
  }

  if(merged._ === 'channel' && min._ === 'channel') {
    merged.title = min.title;
    merged.username = min.username;
    merged.usernames = min.usernames;
    if(min.photo?._ === 'chatPhoto') merged.photo = min.photo;
    else delete (merged as {photo?: ChatPhoto}).photo;
  } else if(merged._ === 'user' && min._ === 'user') {
    if(merged.pFlags.min) {
      merged.first_name = min.first_name;
      merged.last_name = min.last_name;
    }

    // without the flag on the full user the viewer sees a photo of their own: set for the contact or hidden from them
    if(merged.pFlags.min || (merged.pFlags.apply_min_photo && min.pFlags.apply_min_photo)) {
      merged.photo = min.photo?._ === 'userProfilePhotoEmpty' ? undefined : min.photo;
    }
  }

  return merged;
}
