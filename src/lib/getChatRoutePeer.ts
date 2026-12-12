import {isPeerIdText} from '@appManagers/utils/peers/isUser';

/** Imports nothing the scripts the page runs before any module cannot run (the boot snapshot's reader) */
export default function getChatRoutePeer(path: string, p: string | undefined): string | undefined {
  if(path === '#/im') return p || undefined;
  const peer = path.slice(1);
  return peer[0] === '@' || isPeerIdText(peer) ? peer : undefined;
}
