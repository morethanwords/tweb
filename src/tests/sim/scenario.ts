import {TOPIC_COLORS} from '../../lib/appManagers/constants.ts';
import capitalizeFirstLetter from '../../helpers/string/capitalizeFirstLetter.ts';
import type {MessageEntity, MessageMedia} from '@layer';
import {World, peerNumber, isChannelKey, type Copy, type PeerKey, type Topic} from './world.ts';

/** People and chats are named by the author's own words; ids are given in the order of writing, unless set */
export type Scenario = {
  users: {[name: string]: {
    id?: number, firstName?: string, lastName?: string, username?: string, phone?: string, about?: string, premium?: boolean, bot?: boolean,
    verified?: boolean, contacts?: string[], online?: boolean, password?: string
  }},
  groups?: {[name: string]: {id?: number, title?: string, creator: string, members?: string[]}},
  channels?: {[name: string]: {
    id?: number, title?: string, about?: string, username?: string, creator: string, admins?: string[], members?: string[], broadcast?: boolean, forum?: boolean,
    noforwards?: boolean, topics?: {[name: string]: {title?: string, closed?: boolean, pinned?: boolean}}
  }},
  /** In the order they were written, oldest first */
  messages?: ScenarioMessage[],
  /** What each has read before the test begins: everything of the chats named, `'*'` for all of them */
  read?: {[user: string]: string[] | '*'},
  pinnedDialogs?: {[user: string]: string[]}
};

export type ScenarioMessage = {
  from: string,
  /** a user, a group or a channel, by its name */
  to: string,
  text: string,
  entities?: MessageEntity[],
  media?: MessageMedia,
  topic?: string,
  /** the text of the message answered: the last such one of the chat */
  replyTo?: string,
  pinned?: boolean,
  /** seconds before the start of the world; without it they are a minute apart, the last one a minute ago */
  ago?: number
};

const FIRST_USER_ID = 1000;
const FIRST_GROUP_ID = 2000;
const FIRST_CHANNEL_ID = 3000;

/** The ids a scenario gives to its names, for a test to speak to the client in */
export function scenarioIds(scenario: Scenario): {[name: string]: number} {
  const ids: {[name: string]: number} = {};
  const parts = [[scenario.users, FIRST_USER_ID], [scenario.groups, FIRST_GROUP_ID], [scenario.channels, FIRST_CHANNEL_ID]] as const;
  for(const [items, first] of parts) {
    Object.entries(items ?? {}).forEach(([name, item], idx) => {
      if(ids[name] !== undefined) throw new Error(`Scenario: two of them are named ${name}`);
      ids[name] = item.id ?? first + idx + 1;
    });
    const taken = Object.keys(items ?? {}).map((name) => ids[name]);
    if(new Set(taken).size !== taken.length) throw new Error(`Scenario: two of ${Object.keys(items ?? {}).join(', ')} have one id`);
  }
  return ids;
}

export const keyOfName = (scenario: Scenario, ids: {[name: string]: number}, name: string): PeerKey =>
  `${scenario.users[name] ? 'u' : scenario.groups?.[name] ? 'g' : 'c'}${ids[name]}`;

export function fillWorld(world: World, scenario: Scenario) {
  const ids = scenarioIds(scenario);
  const idOf = (name: string) => ids[name] ?? fail(`nobody is named ${name}`);
  const keyOf = (name: string) => {
    idOf(name);
    return keyOfName(scenario, ids, name);
  };

  const messages = scenario.messages ?? [];
  const start = world.date;
  const dates = messages.map(({ago}, idx) => start - (ago ?? (messages.length - idx) * 60));
  const founded = Math.min(start, ...dates) - 60;

  for(const [name, user] of Object.entries(scenario.users)) {
    world.addAccount({
      ...user, id: idOf(name), firstName: user.firstName ?? capitalizeFirstLetter(name), contacts: new Set((user.contacts ?? []).map(idOf)), lastSeen: start - 600
    });
  }

  for(const [name, group] of Object.entries(scenario.groups ?? {})) {
    world.addGroup({
      id: idOf(name), title: group.title ?? capitalizeFirstLetter(name), creatorId: idOf(group.creator), memberIds: (group.members ?? []).map(idOf), date: founded
    });
  }

  const topicIds = new Map<string, number>();
  const closed: Topic[] = [];
  for(const [name, options] of Object.entries(scenario.channels ?? {})) {
    const {topics, admins, members, creator, title, id: _, ...rest} = options;
    const channel = world.addChannel({
      ...rest, broadcast: !!options.broadcast, id: idOf(name), title: title ?? capitalizeFirstLetter(name), creatorId: idOf(creator),
      memberIds: [...new Set([...(admins ?? []), ...(members ?? [])])].map(idOf), date: founded
    });
    (admins ?? []).forEach((admin) => channel.members.get(idOf(admin))!.admin = true);
    world.send({
      fromId: channel.creatorId, peer: `c${channel.id}`, action: {_: 'messageActionChannelCreate', title: channel.title}, date: founded
    });
    Object.entries(topics ?? {}).forEach(([topicName, topic], idx) => {
      const {id} = createTopic(world, {
        channelId: channel.id, userId: channel.creatorId, title: topic.title ?? capitalizeFirstLetter(topicName), iconColor: TOPIC_COLORS[idx % TOPIC_COLORS.length], date: founded
      });
      channel.topics.get(id)!.pinned = topic.pinned;
      if(topic.closed) closed.push(channel.topics.get(id)!);
      topicIds.set(`${name}/${topicName}`, id);
    });
  }

  messages.forEach((message, idx) => {
    const fromId = idOf(message.from), peer = keyOf(message.to);
    const replied = message.replyTo === undefined ? undefined :
      world.history(fromId, peer).filter(({content}) => content.text === message.replyTo).pop() ?? fail(`nothing in ${message.to} says "${message.replyTo}"`);
    const copy = world.send({
      fromId, peer, text: message.text, entities: message.entities, media: message.media, replyToId: replied?.id, date: dates[idx],
      topicId: message.topic === undefined ? undefined : topicIds.get(`${message.to}/${message.topic}`) ?? fail(`${message.to} has no topic ${message.topic}`)
    });
    if(message.pinned) world.pin(fromId, copy, true);
  });
  // what is written in them is from before
  closed.forEach((topic) => topic.closed = true);

  for(const [name, chats] of Object.entries(scenario.read ?? {})) {
    const userId = idOf(name);
    const peers = chats === '*' ? world.listDialogs(userId).map(({dialog}) => dialog.peer) : chats.map(keyOf);
    for(const peer of peers) {
      if(!isChannelKey(peer)) world.read(userId, peer, 0);
      else {
        world.readChannel(userId, peerNumber(peer), 0);
        for(const {id} of world.channel(peerNumber(peer)).topics.values()) {
          world.readTopic(userId, peerNumber(peer), id, world.topMessage(userId, peer, id)?.id ?? 0);
        }
      }
      for(const copy of world.unreadMentions(userId, peer)) copy.unreadMentions.delete(userId);
    }
  }

  for(const [name, chats] of Object.entries(scenario.pinnedDialogs ?? {})) {
    world.reorderPinned(idOf(name), 0, chats.map(keyOf));
  }

  // given again to who has begun in the same second, they would undo what is newer than them
  for(const account of world.accounts.values()) account.uncounted = [];
}

export function createTopic(world: World, options: {
  channelId: number, userId: number, title: string, iconColor?: number, iconEmojiId?: string, date?: number
}): Copy {
  const {channelId, userId, title, iconColor = TOPIC_COLORS[0], iconEmojiId} = options;
  const channel = world.channel(channelId);
  // the topic's id is the id of the message that made it
  const id = channel.nextId;
  channel.topics.set(id, {id, title, iconColor, iconEmojiId, date: options.date ?? world.date, fromId: userId});
  return world.send({
    fromId: userId, peer: `c${channelId}`, topicId: id, date: options.date,
    action: {_: 'messageActionTopicCreate', pFlags: {}, title, icon_color: iconColor, icon_emoji_id: iconEmojiId}
  });
}

function fail(message: string): never {
  throw new Error('Scenario: ' + message);
}
