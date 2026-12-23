import type {Chat} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';

export default function getChatMigratedTo(chat: Chat) {
  const migratedTo = (chat as Chat.chat)?.migrated_to;
  if(migratedTo && (chat as Chat.chat).pFlags.deactivated) {
    return getPeerId(migratedTo);
  }
}
