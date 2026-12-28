/**
 * What a multi-topic action bar can offer for the topics it has selected. An absent key is an
 * action that is not offered at all; the boolean is the direction it would take - `close: false`
 * reopens, `pin: false` unpins.
 */
export type TopicsSelectionActions = Partial<{
  read: boolean,
  mute: boolean,
  pin: boolean,
  close: boolean,
  hide: boolean,
  delete: boolean
}>;

export type TopicSelectionState = {
  unread: boolean,
  muted: boolean,
  pinned: boolean,
  closed: boolean,
  hidden: boolean,
  general: boolean,
  canManage: boolean,
  canPin: boolean,
  canDelete: boolean
};

export default function getTopicsSelectionActions(topics: TopicSelectionState[]): TopicsSelectionActions {
  const actions: TopicsSelectionActions = {};
  const count = topics.length;
  if(!count) {
    return actions;
  }

  let unread = 0, muted = 0, canPin = 0, canUnpin = 0,
    closed = 0, open = 0, canHide = 0, canShow = 0, canDelete = 0;
  for(const topic of topics) {
    if(topic.unread) ++unread;
    if(topic.muted) ++muted;
    if(topic.canDelete) ++canDelete;

    // * a hidden topic is out of the list's order and out of its own state: it is neither pinned
    // * nor closed until it is shown again
    if(topic.canPin && !topic.hidden) {
      if(topic.pinned) ++canUnpin;
      else ++canPin;
    }

    if(!topic.canManage) {
      continue;
    }

    if(!topic.hidden) {
      if(topic.closed) ++closed;
      else ++open;
    }

    if(topic.general) {
      if(topic.hidden) ++canShow;
      else ++canHide;
    }
  }

  if(unread) actions.read = true;

  actions.mute = !muted;

  if(canPin === 1 && !canUnpin) actions.pin = true;
  else if(canUnpin === 1 && !canPin) actions.pin = false;

  if(!closed && open) actions.close = true;
  else if(!open && closed) actions.close = false;

  if(count === 1) {
    if(canHide) actions.hide = true;
    else if(canShow) actions.hide = false;
  }

  if(canDelete === count) actions.delete = true;

  return actions;
}
