import type {
  Chat, InputPrivacyRule, MediaArea, MessageEntity, MessageMedia, PeerStories, PrivacyRule, Reaction, ReactionCount, StoryItem, StoryView, StoryViews, User
} from '@layer';
import lastItem from '../../../helpers/array/lastItem.ts';
import {isGroupKey, isUserKey, peerNumber, raise, toPeer, type PeerKey, type World} from '../world.ts';
import {answerUpdates, defineMethods, onServer, readablePeer, withPeers, type MethodContext, type Params} from '../server.ts';
import {toMessageMedia} from '../media.ts';
import {APP_CONFIG, savePrivacyRule} from './boot.ts';
import {reactionKey} from './reactions.ts';

type Story = {
  id: number,
  owner: PeerKey,
  fromId: number,
  date: number,
  expireDate: number,
  media: MessageMedia,
  mediaAreas?: MediaArea[],
  caption?: string,
  entities?: MessageEntity[],
  /** the first rule that names the viewer decides; a channel's story has none: who reads the channel sees it */
  privacy: PrivacyRule[],
  pinned?: boolean,
  noforwards?: boolean,
  edited?: boolean,
  revision: number,
  views: Map<number, {date: number, reaction?: Reaction}>
};

type OwnerState = {
  nextId: number,
  stories: Map<number, Story>
};

type Feed = {userId: number, hidden: boolean, signature: string, given: PeerKey[]};

type StoriesState = {
  owners: Map<PeerKey, OwnerState>,
  /** by `<user>/<peer>` */
  readTills: Map<string, number>,
  hiddenPeers: Set<string>,
  closeFriends: Map<number, Set<number>>,
  /** by the `state` given out */
  feeds: Map<string, Feed>,
  /** peers on a page of the feed */
  feedPageSize: number
};

const DAY = 24 * 3600;
const MAX_RECENT_VIEWERS = 3;
/** Stories of a peer the feed gives whole, from the first unread one; the others are storyItemSkipped. The real server's rule is not known */
const WHOLE_IN_FEED = 1;
// what the official clients take when the app's config names no limit
const CAPTION_LIMIT = 200;
const PREMIUM_CAPTION_LIMIT = 2048;

const states = new WeakMap<World, StoriesState>();

export function storiesOf(world: World): StoriesState {
  let state = states.get(world);
  if(!state) {
    state = {
      owners: new Map(), readTills: new Map(), hiddenPeers: new Set(), closeFriends: new Map(), feeds: new Map(), feedPageSize: 20
    };
    states.set(world, state);
  }
  return state;
}

const pairKey = (userId: number, peer: PeerKey) => `${userId}/${peer}`;
const readTillOf = (world: World, userId: number, peer: PeerKey) => storiesOf(world).readTills.get(pairKey(userId, peer)) ?? 0;

function ownerState(world: World, owner: PeerKey): OwnerState {
  const {owners} = storiesOf(world);
  let state = owners.get(owner);
  if(!state) owners.set(owner, state = {nextId: 1, stories: new Map()});
  return state;
}

// * who sees what

type StoryRight = 'post_stories' | 'edit_stories' | 'delete_stories';
const STORY_RIGHTS: StoryRight[] = ['post_stories', 'edit_stories', 'delete_stories'];

const hasStoryRight = (world: World, userId: number, owner: PeerKey, right: StoryRight) =>
  isUserKey(owner) ? peerNumber(owner) === userId : world.hasRight(userId, owner, right);
const manages = (world: World, userId: number, owner: PeerKey) => STORY_RIGHTS.some((right) => hasStoryRight(world, userId, owner, right));
const isActive = (world: World, {expireDate}: Story) => expireDate > world.date;

function isNamedBy(world: World, rule: PrivacyRule, ownerId: number, viewerId: number): boolean {
  const viewer = world.account(viewerId);
  switch(rule._) {
    case 'privacyValueAllowAll':
    case 'privacyValueDisallowAll': return true;
    case 'privacyValueAllowContacts':
    case 'privacyValueDisallowContacts': return world.account(ownerId).contacts.has(viewerId);
    case 'privacyValueAllowCloseFriends': return !!storiesOf(world).closeFriends.get(ownerId)?.has(viewerId);
    case 'privacyValueAllowUsers':
    case 'privacyValueDisallowUsers': return rule.users.some((id) => +id === viewerId);
    case 'privacyValueAllowChatParticipants':
    case 'privacyValueDisallowChatParticipants': return rule.chats.some((id) => (world.groups.get(+id) ?? world.channels.get(+id))?.members.has(viewerId));
    case 'privacyValueAllowPremium': return !!viewer.premium;
    case 'privacyValueAllowBots':
    case 'privacyValueDisallowBots': return !!viewer.bot;
  }
}

function canSee(world: World, viewerId: number, story: Story) {
  const {owner, pinned, privacy} = story;
  if(manages(world, viewerId, owner)) return true;
  if(!isActive(world, story) && !pinned) return false;
  if(!isUserKey(owner)) return true;
  const rule = privacy.find((rule) => isNamedBy(world, rule, peerNumber(owner), viewerId));
  return !!rule && rule._.startsWith('privacyValueAllow');
}

/** Oldest first */
function visibleStories(world: World, viewerId: number, owner: PeerKey) {
  return [...storiesOf(world).owners.get(owner)?.stories.values() ?? []].filter((story) => canSee(world, viewerId, story));
}

const activeStories = (world: World, viewerId: number, owner: PeerKey) => visibleStories(world, viewerId, owner).filter((story) => isActive(world, story));

/** The peers whose stories come to this account by themselves */
const followedBy = (world: World, userId: number): PeerKey[] => [
  `u${userId}`,
  ...[...world.account(userId).contacts].filter((id) => id !== userId).map((id): PeerKey => `u${id}`),
  ...[...world.channels.values()].filter(({members}) => members.has(userId)).map(({id}): PeerKey => `c${id}`)
];

function followersOf(world: World, owner: PeerKey) {
  if(!isUserKey(owner)) return world.membersOf(owner);
  const id = peerNumber(owner);
  return [id, ...[...world.accounts.values()].filter((account) => account.id !== id && account.contacts.has(id)).map((account) => account.id)];
}

/** Who is told of a change: an expired story, kept on the page of its owner, concerns only those who manage it */
function audienceOf(world: World, story: Story) {
  if(storiesOf(world).owners.get(story.owner)?.stories.get(story.id) !== story) return [];
  return followersOf(world, story.owner).filter((id) => canSee(world, id, story) && (isActive(world, story) || manages(world, id, story.owner)));
}

/** Whoever loses sight of the story by the change is told it is deleted */
function change(world: World, story: Story, apply: () => void) {
  const before = audienceOf(world, story);
  apply();
  ++story.revision;
  const after = new Set(audienceOf(world, story));
  for(const id of new Set([...before, ...after])) {
    world.tell(id, {
      _: 'updateStory', peer: toPeer(story.owner), story: after.has(id) ? renderStory(world, id, story) : {_: 'storyItemDeleted', id: story.id}
    });
  }
}

// * as one account sees it

/** The names are kept for a day past the end of the story, and for as long as they like for the ones with Premium */
function areViewersKept(world: World, story: Story) {
  return isUserKey(story.owner) &&
    (!!world.account(peerNumber(story.owner)).premium || world.date < story.expireDate + APP_CONFIG.story_viewers_expire_period);
}

type Viewer = {userId: number, date: number, reaction?: Reaction};

/** Newest first */
const viewersOf = ({views}: Story): Viewer[] =>
  [...views].map(([userId, view]) => ({userId, ...view})).sort((a, b) => b.date - a.date || b.userId - a.userId);

function renderViews(world: World, story: Story): StoryViews {
  const viewers = viewersOf(story), counts = new Map<string, ReactionCount>();
  for(const {reaction} of viewers) {
    if(!reaction) continue;
    const key = reactionKey(reaction), count = counts.get(key);
    if(count) ++count.count;
    else counts.set(key, {_: 'reactionCount', reaction, count: 1});
  }

  const hasViewers = areViewersKept(world, story);
  return {
    _: 'storyViews', pFlags: hasViewers ? {has_viewers: true} : {}, views_count: viewers.length,
    reactions: counts.size ? [...counts.values()] : undefined, reactions_count: viewers.filter(({reaction}) => reaction).length,
    recent_viewers: hasViewers && viewers.length ? viewers.slice(0, MAX_RECENT_VIEWERS).map(({userId}) => userId) : undefined
  };
}

function audienceFlag({owner, privacy}: Story): 'public' | 'close_friends' | 'contacts' | 'selected_contacts' {
  const has = (_: PrivacyRule['_']) => privacy.some((rule) => rule._ === _);
  if(!isUserKey(owner) || has('privacyValueAllowAll')) return 'public';
  return has('privacyValueAllowCloseFriends') ? 'close_friends' : has('privacyValueAllowContacts') ? 'contacts' : 'selected_contacts';
}

function renderStory(world: World, viewerId: number, story: Story): StoryItem.storyItem {
  const {owner, fromId} = story;
  const isOwn = owner === `u${viewerId}`;
  const pFlags: StoryItem.storyItem['pFlags'] = {};
  pFlags[audienceFlag(story)] = true;
  if(fromId === viewerId) pFlags.out = true;
  if(story.pinned) pFlags.pinned = true;
  if(story.noforwards) pFlags.noforwards = true;
  if(story.edited) pFlags.edited = true;
  const isGroup = !isUserKey(owner) && !world.channel(peerNumber(owner)).broadcast;
  return {
    _: 'storyItem', pFlags, id: story.id, date: story.date, expire_date: story.expireDate, from_id: isGroup ? toPeer(`u${fromId}`) : undefined,
    caption: story.caption, entities: story.entities, media: story.media, media_areas: story.mediaAreas,
    privacy: isOwn ? story.privacy : undefined, views: isOwn || !isUserKey(owner) ? renderViews(world, story) : undefined,
    sent_reaction: story.views.get(viewerId)?.reaction
  };
}

function renderSkipped(story: Story): StoryItem.storyItemSkipped {
  return {
    _: 'storyItemSkipped', pFlags: audienceFlag(story) === 'close_friends' ? {close_friends: true} : {}, id: story.id, date: story.date,
    expire_date: story.expireDate
  };
}

function renderPeerStories(world: World, viewerId: number, owner: PeerKey, wholeCount = Infinity): PeerStories {
  const active = activeStories(world, viewerId, owner), readTill = readTillOf(world, viewerId, owner);
  const first = Math.max(0, active.findIndex(({id}) => id > readTill));
  return {
    _: 'peerStories', peer: toPeer(owner), max_read_id: readTill || undefined,
    stories: active.map((story, idx) => idx >= first && idx < first + wholeCount ? renderStory(world, viewerId, story) : renderSkipped(story))
  };
}

function addStoryFields(world: World, viewerId: number, key: PeerKey, peer: User.user | Chat.channel) {
  const {owners, hiddenPeers, closeFriends} = storiesOf(world);
  const last = lastItem(activeStories(world, viewerId, key));
  if(last) peer.stories_max_id = {_: 'recentStory', pFlags: {}, max_id: last.id};
  else if(owners.has(key)) peer.pFlags.stories_unavailable = true;
  if(hiddenPeers.has(pairKey(viewerId, key))) peer.pFlags.stories_hidden = true;
  if(peer._ === 'user' && closeFriends.get(viewerId)?.has(peerNumber(key))) peer.pFlags.close_friend = true;
}

// * the feed

function feedPeers(world: World, userId: number, hidden: boolean) {
  const {hiddenPeers} = storiesOf(world);
  return followedBy(world, userId).flatMap((peer) => {
    const last = lastItem(activeStories(world, userId, peer));
    if(!last || hiddenPeers.has(pairKey(userId, peer)) !== hidden) return [];
    return [{
      peer, date: last.date, isMe: +(peer === `u${userId}`), isUnread: +(last.id > readTillOf(world, userId, peer)),
      isPremium: +(isUserKey(peer) && !!world.account(peerNumber(peer)).premium)
    }];
  }).sort((a, b) => b.isMe - a.isMe || b.isUnread - a.isUnread || b.isPremium - a.isPremium || b.date - a.date).map(({peer}) => peer);
}

function getAllStories(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const {feeds, feedPageSize} = storiesOf(world);
  const hidden = !!params.hidden;
  const peers = feedPeers(world, userId, hidden);
  const signature = JSON.stringify(peers.map((peer) =>
    [peer, readTillOf(world, userId, peer), activeStories(world, userId, peer).map(({id, revision}) => [id, revision])]));
  const stealthMode = {_: 'storiesStealthMode'};

  const known = params.state ? feeds.get(params.state) : undefined;
  const previous = known?.userId === userId && known.hidden === hidden ? known : undefined;
  if(previous && !params.next && previous.signature === signature) {
    return {_: 'stories.allStoriesNotModified', state: params.state, stealth_mode: stealthMode};
  }

  const continued = params.next ? previous : undefined;
  const rest = peers.filter((peer) => !continued?.given.includes(peer));
  const page = rest.slice(0, feedPageSize);
  const state = String(feeds.size + 1);
  // the signature is the first page's: what has changed since is not known to who reads the pages after it
  feeds.set(state, {userId, hidden, signature: continued?.signature ?? signature, given: [...continued?.given ?? [], ...page]});
  return withPeers(context, {
    _: 'stories.allStories', pFlags: rest.length > page.length ? {has_more: true} : {}, count: peers.length, state,
    peer_stories: page.map((peer) => renderPeerStories(world, userId, peer, WHOLE_IN_FEED)), stealth_mode: stealthMode
  });
}

// * what a request names

function storyPeer(context: MethodContext, input: any): PeerKey {
  const peer = readablePeer(context, input);
  return isGroupKey(peer) ? raise(400, 'PEER_ID_INVALID') : peer;
}

function assertStoryRight({world, userId}: MethodContext, owner: PeerKey, right: StoryRight) {
  if(!hasStoryRight(world, userId, owner, right)) raise(400, isUserKey(owner) ? 'PEER_ID_INVALID' : 'CHAT_ADMIN_REQUIRED');
}

function managedPeer(context: MethodContext, input: any, right: StoryRight): PeerKey {
  const peer = storyPeer(context, input);
  assertStoryRight(context, peer, right);
  return peer;
}

/** For one's own story the right to post is enough */
function assertCanTouch(context: MethodContext, {owner, fromId}: Story, right: StoryRight) {
  if(fromId !== context.userId || !hasStoryRight(context.world, fromId, owner, 'post_stories')) assertStoryRight(context, owner, right);
}

function readIds(params: Params): number[] {
  return params.id.length ? [...new Set<number>(params.id)] : raise(400, 'STORY_ID_EMPTY');
}

function assertEverPosted({world}: MethodContext, owner: PeerKey) {
  if(!storiesOf(world).owners.has(owner)) raise(400, 'STORIES_NEVER_CREATED');
}

function findStory({world, userId}: MethodContext, owner: PeerKey, id: number): Story {
  const story = storiesOf(world).owners.get(owner)?.stories.get(id);
  return story && canSee(world, userId, story) ? story : raise(400, 'STORY_ID_INVALID');
}

const findStories = ({world, userId}: MethodContext, owner: PeerKey, ids: number[]) => {
  const visible = new Map(visibleStories(world, userId, owner).map((story) => [story.id, story]));
  return ids.flatMap((id) => visible.get(id) ?? []);
};

function giveStories(context: MethodContext, stories: Story[], count = stories.length) {
  return withPeers(context, {_: 'stories.stories', count, stories: stories.map((story) => renderStory(context.world, context.userId, story))});
}

/** Newest first, the ones older than `offset_id` */
function givePage(context: MethodContext, stories: Story[], params: Params) {
  const page = stories.filter(({id}) => !params.offset_id || id < params.offset_id).sort((a, b) => b.id - a.id).slice(0, params.limit);
  return giveStories(context, page, stories.length);
}

function readMedia(context: MethodContext, params: Params): MessageMedia {
  const media = toMessageMedia(context, params.media) ?? raise(400, 'MEDIA_EMPTY');
  const isVideo = media._ === 'messageMediaDocument' && media.document?._ === 'document' &&
    media.document.attributes.some(({_}) => _ === 'documentAttributeVideo');
  return isVideo || media._ === 'messageMediaPhoto' ? media : raise(400, 'MEDIA_TYPE_INVALID');
}

function readCaption({world, userId}: MethodContext, params: Params): Pick<Story, 'caption' | 'entities'> {
  const caption: string = params.caption ?? '';
  if(caption.length > (world.account(userId).premium ? PREMIUM_CAPTION_LIMIT : CAPTION_LIMIT)) raise(400, 'MEDIA_CAPTION_TOO_LONG');
  return {caption: caption || undefined, entities: params.entities?.length ? params.entities : undefined};
}

/** An error of the test and not an answer: half of the request would be lost in silence */
function assertSimulated(params: Params) {
  const names = params.music ? ['music'] : [];
  if(params.media_areas?.some(({_}: {_: string}) => _.startsWith('input'))) names.push('media_areas');
  if(names.length) throw new Error(`Stories: ${names.join(', ')} not simulated`);
}

// * posting and editing

export type NewStory = Pick<Story, 'owner' | 'media'> & Partial<Pick<Story, 'fromId' | 'date' | 'mediaAreas' | 'caption' | 'entities' | 'privacy' | 'pinned' | 'noforwards'>>;

/** For a scenario or a test, at any date: the client posts none. The stories of a peer are to be posted in the order of their dates */
export function postStory(world: World, options: NewStory): number {
  const {owner, date = world.date, ...rest} = options;
  const fromId = options.fromId ?? (isUserKey(owner) ? peerNumber(owner) : world.channel(peerNumber(owner)).creatorId);
  const state = ownerState(world, owner);
  const story: Story = {privacy: [{_: 'privacyValueAllowAll'}], ...rest, id: state.nextId++, owner, fromId, date, expireDate: date + DAY, revision: 0, views: new Map()};
  change(world, story, () => state.stories.set(story.id, story));
  return story.id;
}

function editStory(context: MethodContext, params: Params) {
  const {world} = context;
  assertSimulated(params);
  const owner = storyPeer(context, params.peer);
  const story = findStory(context, owner, params.id);
  assertCanTouch(context, story, 'edit_stories');
  const content: Partial<Story> = {
    ...(params.media && {media: readMedia(context, params)}),
    ...(params.media_areas && {mediaAreas: params.media_areas}),
    ...((params.caption !== undefined || params.entities !== undefined) && readCaption(context, params))
  };
  const settings: Partial<Story> = params.privacy_rules && isUserKey(owner) ? {privacy: params.privacy_rules.map((rule: InputPrivacyRule) => savePrivacyRule(context, rule))} : {};
  const isChanged = (fields: Partial<Story>) => Object.entries(fields).some(([name, value]) => JSON.stringify(value) !== JSON.stringify(story[name as keyof Story]));
  const isRewritten = isChanged(content);
  if(!isRewritten && !isChanged(settings)) raise(400, 'STORY_NOT_MODIFIED');
  change(world, story, () => Object.assign(story, content, settings, isRewritten && {edited: true}));
  return answerUpdates(context);
}

// * viewing

function addView(world: World, userId: number, story: Story) {
  if(story.owner === `u${userId}` || story.views.has(userId)) return;
  story.views.set(userId, {date: world.date});
}

function readStories(context: MethodContext, params: Params): number[] {
  const {world, userId} = context;
  const owner = storyPeer(context, params.peer);
  if(!(params.max_id > 0)) raise(400, 'MAX_ID_INVALID');
  assertEverPosted(context, owner);
  const readTill = readTillOf(world, userId, owner);
  const read = activeStories(world, userId, owner).filter(({id}) => id > readTill && id <= params.max_id);
  const last = lastItem(read);
  if(!last) return [];
  storiesOf(world).readTills.set(pairKey(userId, owner), last.id);
  read.forEach((story) => addView(world, userId, story));
  world.tell(userId, {_: 'updateReadStories', peer: toPeer(owner), max_id: last.id});
  return read.map(({id}) => id);
}

function getStoryViewsList(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const owner = storyPeer(context, params.peer);
  if(owner !== `u${userId}`) raise(400, 'PEER_ID_INVALID');
  const story = findStory(context, owner, params.id);
  const all = viewersOf(story), {contacts} = world.account(userId);
  const query = params.q?.trim().toLowerCase();
  const isNamed = (id: number) => {
    const {firstName, lastName = '', username = ''} = world.account(id);
    return `${firstName} ${lastName} ${username}`.toLowerCase().split(/\s+/).some((word) => word.startsWith(query));
  };
  const isReacted = ({reaction}: Viewer) => +(!!params.reactions_first && !!reaction);
  const compare = (a: Viewer, b: Viewer) => isReacted(b) - isReacted(a) || b.date - a.date || b.userId - a.userId;
  const kept = areViewersKept(world, story) ? all : all.filter(({reaction}) => reaction);
  const matching = kept.filter(({userId}) => (!params.just_contacts || contacts.has(userId)) && (!query || isNamed(userId))).sort(compare);

  // a place among the viewers and not a number of them: new ones come on top while the pages are read
  let rest = matching;
  if(params.offset) {
    const [reacted, date, id] = params.offset.split('_').map(Number);
    if(!(id > 0)) raise(400, 'OFFSET_INVALID');
    rest = matching.filter((viewer) => (reacted - isReacted(viewer) || date - viewer.date || id - viewer.userId) > 0);
  }

  const page = rest.slice(0, params.limit), last = lastItem(page);
  return withPeers(context, {
    _: 'stories.storyViewsList', count: matching.length, views_count: all.length, forwards_count: 0, reactions_count: all.filter(({reaction}) => reaction).length,
    views: page.map(({userId, date, reaction}): StoryView.storyView => ({_: 'storyView', pFlags: {}, user_id: userId, date, reaction})),
    next_offset: last && page.length < rest.length ? [isReacted(last), last.date, last.userId].join('_') : undefined
  });
}

function sendReaction(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const owner = storyPeer(context, params.peer);
  const story = findStory(context, owner, params.story_id);
  const reaction: Reaction = params.reaction;
  if(reaction._ === 'reactionPaid') raise(400, 'REACTION_INVALID');
  const isRemoved = reaction._ === 'reactionEmpty';
  const previous = story.views.get(userId)?.reaction;
  if(isRemoved ? !previous : previous && reactionKey(previous) === reactionKey(reaction)) return answerUpdates(context);

  story.views.set(userId, {date: story.views.get(userId)?.date ?? world.date, reaction: isRemoved ? undefined : reaction});
  world.tell(userId, {_: 'updateSentStoryReaction', peer: toPeer(owner), story_id: story.id, reaction});
  if(!isRemoved && isUserKey(owner) && peerNumber(owner) !== userId) {
    world.tell(peerNumber(owner), {_: 'updateNewStoryReaction', story_id: story.id, peer: toPeer(`u${userId}`), reaction});
  }
  return answerUpdates(context);
}

onServer(({world}) => {
  const {renderUser, renderChat} = world;
  world.renderUser = (viewerId, id) => {
    const user = renderUser.call(world, viewerId, id);
    addStoryFields(world, viewerId, `u${id}`, user);
    return user;
  };
  world.renderChat = (viewerId, key) => {
    const chat = renderChat.call(world, viewerId, key);
    if(chat._ === 'channel') addStoryFields(world, viewerId, key, chat);
    return chat;
  };
});

defineMethods({
  'stories.getAllStories': getAllStories,

  // a basic group has none, and clients ask
  'stories.getPeerStories': (context, params) => withPeers(context, {
    _: 'stories.peerStories', stories: renderPeerStories(context.world, context.userId, readablePeer(context, params.peer))
  }),

  // what is not there any more is left out: the client takes it for deleted
  'stories.getStoriesByID': (context, params) => {
    const owner = storyPeer(context, params.peer), ids = readIds(params);
    assertEverPosted(context, owner);
    return giveStories(context, findStories(context, owner, ids));
  },

  'stories.getPinnedStories': (context, params) =>
    givePage(context, visibleStories(context.world, context.userId, storyPeer(context, params.peer)).filter(({pinned}) => pinned), params),

  'stories.getStoriesArchive': (context, params) =>
    givePage(context, visibleStories(context.world, context.userId, managedPeer(context, params.peer, 'edit_stories')), params),

  'stories.getPeerMaxIDs': (context, params) => params.id.map((input: any) => {
    const {world, userId} = context;
    return {_: 'recentStory', pFlags: {}, max_id: lastItem(activeStories(world, userId, readablePeer(context, input)))?.id};
  }),

  'stories.getAllReadPeerStories': (context) => {
    const {world, userId} = context;
    return answerUpdates(context, followedBy(world, userId).flatMap((peer) => {
      const readTill = readTillOf(world, userId, peer);
      return readTill ? [{_: 'updateReadStories' as const, peer: toPeer(peer), max_id: readTill}] : [];
    }));
  },

  'stories.editStory': editStory,

  'stories.deleteStories': (context, params) => {
    const owner = storyPeer(context, params.peer);
    const found = findStories(context, owner, readIds(params));
    found.forEach((story) => assertCanTouch(context, story, 'delete_stories'));
    for(const story of found) change(context.world, story, () => ownerState(context.world, owner).stories.delete(story.id));
    return found.map(({id}) => id);
  },

  'stories.togglePinned': (context, params) => {
    const owner = managedPeer(context, params.peer, 'edit_stories');
    const changed = findStories(context, owner, readIds(params)).filter(({pinned}) => !!pinned !== params.pinned);
    for(const story of changed) change(context.world, story, () => story.pinned = params.pinned);
    return changed.map(({id}) => id);
  },

  'stories.readStories': readStories,

  'stories.incrementStoryViews': (context, params) => {
    const owner = storyPeer(context, params.peer), ids = readIds(params);
    assertEverPosted(context, owner);
    findStories(context, owner, ids).forEach((story) => addView(context.world, context.userId, story));
    return true;
  },

  'stories.getStoryViewsList': getStoryViewsList,

  'stories.getStoriesViews': (context, params) => {
    const {world, userId} = context;
    const owner = storyPeer(context, params.peer);
    if(isUserKey(owner) && peerNumber(owner) !== userId) raise(400, 'PEER_ID_INVALID');
    // one for every id, in their order: the client tells them apart by the place
    const views = (params.id as number[]).map((id): StoryViews => {
      const [story] = findStories(context, owner, [id]);
      return story ? renderViews(world, story) : {_: 'storyViews', pFlags: {}, views_count: 0};
    });
    const viewerIds = new Set(views.flatMap(({recent_viewers: ids}) => (ids ?? []).map(Number)));
    return {_: 'stories.storyViews', views, users: [...viewerIds].map((id) => world.renderUser(userId, id))};
  },

  'stories.sendReaction': sendReaction,

  'stories.togglePeerStoriesHidden': (context, params) => {
    const {world, userId} = context;
    const key = pairKey(userId, storyPeer(context, params.peer)), {hiddenPeers} = storiesOf(world);
    if(params.hidden) hiddenPeers.add(key);
    else hiddenPeers.delete(key);
    return true;
  },

  'contacts.editCloseFriends': ({world, userId}, params) => {
    const {contacts} = world.account(userId);
    storiesOf(world).closeFriends.set(userId, new Set((params.id as (string | number)[]).map(Number).filter((id) => contacts.has(id))));
    return true;
  }
});
