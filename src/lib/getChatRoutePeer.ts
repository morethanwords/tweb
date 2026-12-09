import {isPeerIdText} from '@appManagers/utils/peers/isUser';

/**
 * The peer a chat route of the address's fragment names (appImManager's routes): `#/im?p=<peer>` (`p` the parameter),
 * or a bare `#<peer>` - a username (`@name`) or a peer id. Nothing for any other bare fragment (an in-page anchor such
 * as the skip link's `#column-center`). `path` is the fragment before its `?`. Imports nothing the scripts the page
 * runs before any module cannot run (the boot snapshot's reader)
 */
export default function getChatRoutePeer(path: string, p: string | undefined): string | undefined {
  if(path === '#/im') return p || undefined;
  const peer = path.slice(1);
  return peer[0] === '@' || isPeerIdText(peer) ? peer : undefined;
}
