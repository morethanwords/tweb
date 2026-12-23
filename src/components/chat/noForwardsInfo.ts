import type {Chat, User, UserFull} from '@layer';
import type {LangPackKey} from '@lib/langPack';

export default function getNoForwardsInfo(options: {
  peer: User | Chat,
  userFullFlags?: UserFull.userFull['pFlags']
}): {langPackKey: LangPackKey, withName?: true} {
  const {peer, userFullFlags} = options;
  if(peer?._ === 'user') {
    if(peer.pFlags.bot) return {langPackKey: 'ForwardsRestrictedInfoBot'};
    if(userFullFlags?.noforwards_my_enabled) return {langPackKey: 'ForwardsRestrictedInfoUserBecauseYou'};
    if(userFullFlags?.noforwards_peer_enabled) return {langPackKey: 'ForwardsRestrictedInfoUserBecauseUser', withName: true};
    return {langPackKey: 'ForwardsRestrictedInfoUser'};
  }

  const isBroadcast = peer?._ === 'channel' && !!peer.pFlags.broadcast;
  return {langPackKey: isBroadcast ? 'ForwardsRestrictedInfoChannel' : 'ForwardsRestrictedInfoGroup'};
}
