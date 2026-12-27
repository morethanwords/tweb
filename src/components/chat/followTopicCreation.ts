import type {ChatTarget} from '@components/chat/chatTarget';
import {isTempId} from '@appManagers/utils/messages/isTempId';
import ListenerSetter from '@helpers/listenerSetter';
import rootScope, {BroadcastEvents} from '@lib/rootScope';

/** A bot's topic still being created gets its id later, with its chat open or not: `target` takes that id then */
export default function followTopicCreation(target: ChatTarget) {
  if(!target.threadId || !isTempId(target.threadId)) {
    return;
  }

  const isFor = ({peerId, tempId}: BroadcastEvents['botforum_pending_topic_failed']) => peerId === target.peerId && tempId === target.threadId;
  const listenerSetter = new ListenerSetter();
  listenerSetter.add(rootScope)('botforum_pending_topic_created', (created) => {
    if(!created.newId || !isFor(created)) return;
    target.threadId = created.newId;
    listenerSetter.removeAll();
  });
  listenerSetter.add(rootScope)('botforum_pending_topic_failed', (failed) => {
    if(isFor(failed)) listenerSetter.removeAll();
  });
}
