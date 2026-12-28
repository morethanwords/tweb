import type {ChatFull, UserFull} from '@layer';

/** The user has hidden the peer's translation bar: the server keeps it. */
export default function isPeerTranslationHidden(fullPeer: ChatFull | UserFull | undefined) {
  return !!fullPeer && 'pFlags' in fullPeer && !!fullPeer.pFlags.translations_disabled;
}
