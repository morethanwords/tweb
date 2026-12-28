import {describe, expect, it} from 'vitest';
import {SimServer, addDocument, addPhoto, keyOfName, scenarioIds, type Scenario} from './sim/index.ts';
import {postStory, storiesOf} from './sim/methods/stories.ts';
import {writeResult} from './sim/mtproto/tl.ts';
import {call, inputPeerOf} from './sim/testing.ts';

const START = 1_800_000_000;
const DAY = 24 * 3600;
const HEART = {_: 'reactionEmoji', emoticon: '❤'};
const FIRE = {_: 'reactionEmoji', emoticon: '🔥'};
const EVERYONE = [{_: 'inputPrivacyValueAllowAll'}];
const CONTACTS = [{_: 'inputPrivacyValueAllowContacts'}];

// ann's stories reach bob and cat, who have ann in their contacts; dan is a stranger
const scenario: Scenario = {
  users: {
    ann: {contacts: ['bob', 'cat'], premium: true}, bob: {contacts: ['ann', 'cat', 'eve']}, cat: {contacts: ['ann']}, dan: {}, eve: {}
  },
  groups: {team: {creator: 'ann', members: ['cat']}},
  channels: {news: {creator: 'ann', members: ['bob'], broadcast: true}}
};

function box() {
  let time = START;
  const ids = scenarioIds(scenario);
  const server = new SimServer({now: () => time * 1000, scenario});
  const {world} = server;
  const keyOf = (name: string) => keyOfName(scenario, ids, name);
  const peerOf = (viewer: string, name: string) => inputPeerOf(server, ids[viewer], keyOf(name));
  const userOf = (viewer: string, name: string) => ({...peerOf(viewer, name), _: 'inputUser'});
  const photo = () => addPhoto(server, {bytes: new Uint8Array([1, 2, 3]), width: 720, height: 1280});
  /** A session with what has been pushed to it */
  const open = (name: string) => {
    const session = server.connect(ids[name]), pushed: any[] = [];
    session.onUpdates = (updates: any) => {
      writeResult(updates, 'Updates');
      pushed.push(...updates.updates);
    };
    return {session, pushed};
  };
  /** The ids another one gets of a peer's active stories */
  const seen = (viewer: string, name: string) =>
    call(server.connect(ids[viewer]), 'stories.getPeerStories', {peer: peerOf(viewer, name)}).stories.stories.map(({id}: any) => id);
  return {
    server, world, ids, keyOf, peerOf, userOf, open, seen, wait: (seconds: number) => time += seconds,
    as: (name: string, method: string, params: any = {}) => call(server.connect(ids[name]), method, params),
    post: (name: string, more = {}) => postStory(world, {owner: keyOf(name), media: photo(), ...more})
  };
}

describe('a new story', () => {
  it('comes to its author and to the ones who have the author in their contacts', () => {
    const {ids, open, post} = box();
    const ann = open('ann'), bob = open('bob'), dan = open('dan');
    post('ann', {caption: 'Hello'});
    expect(ann.pushed).toMatchObject([
      {_: 'updateStory', peer: {user_id: ids.ann}, story: {_: 'storyItem', id: 1, caption: 'Hello', date: START, expire_date: START + DAY, pFlags: {out: true, public: true}}}
    ]);
    expect(bob.pushed).toMatchObject([{_: 'updateStory', peer: {user_id: ids.ann}, story: {_: 'storyItem', id: 1}}]);
    expect(bob.pushed[0].story).not.toHaveProperty('privacy');
    expect(bob.pushed[0].story).not.toHaveProperty('views');
    expect(bob.pushed[0].story.pFlags).not.toHaveProperty('out');
    expect(dan.pushed).toEqual([]);
  });

  it('is not there to ask about: a basic group has none, a channel one is not in is private, somebody has never posted', () => {
    const {as, peerOf, seen} = box();
    expect(seen('cat', 'team')).toEqual([]);
    expect(() => seen('dan', 'news')).toThrow('CHANNEL_PRIVATE');
    expect(() => as('bob', 'stories.getStoriesByID', {peer: peerOf('bob', 'bob'), id: [1]})).toThrow('STORIES_NEVER_CREATED');
  });

  it('is edited into a photo or a video, and only by who may', () => {
    const {as, server, peerOf, post} = box();
    ['ann', 'bob', 'news'].forEach((name) => post(name));
    const edit = (name: string, media: any) => as('bob', 'stories.editStory', {peer: peerOf('bob', name), id: 1, media});
    const input = (attributes: any[]) => {
      const {document} = addDocument(server, {bytes: new Uint8Array([1]), mimeType: 'video/mp4', attributes});
      const {id, access_hash, file_reference} = document as any;
      return {_: 'inputMediaDocument', pFlags: {}, id: {_: 'inputDocument', id, access_hash, file_reference}};
    };
    const video = input([{_: 'documentAttributeVideo', pFlags: {}, duration: 1, w: 1, h: 1}]);
    expect(() => edit('bob', input([]))).toThrow('MEDIA_TYPE_INVALID');
    expect(() => edit('news', video)).toThrow('CHAT_ADMIN_REQUIRED');
    expect(() => edit('ann', video)).toThrow('PEER_ID_INVALID');
    expect(edit('bob', video).updates).toMatchObject([{_: 'updateStory', story: {media: {_: 'messageMediaDocument'}, pFlags: {edited: true}}}]);
  });
});

describe('privacy', () => {
  // ann has bob and cat in the contacts; the exceptions are written before the rule for all
  it.each([
    ['everyone', () => EVERYONE, 'public', ['bob', 'cat', 'dan']],
    ['contacts', () => CONTACTS, 'contacts', ['bob', 'cat']],
    ['contacts but one', ({userOf}: any) => [{_: 'inputPrivacyValueDisallowUsers', users: [userOf('ann', 'bob')]}, ...CONTACTS], 'contacts', ['cat']],
    ['close friends', () => [{_: 'inputPrivacyValueAllowCloseFriends'}], 'close_friends', ['bob']],
    ['chosen people', ({userOf}: any) => [{_: 'inputPrivacyValueAllowUsers', users: [userOf('ann', 'dan')]}], 'selected_contacts', ['dan']],
    ['members of a group', ({ids}: any) => [{_: 'inputPrivacyValueAllowChatParticipants', chats: [ids.team]}], 'selected_contacts', ['cat']]
  ] as [string, (world: any) => any[], string, string[]][])('%s', (_, rules, flag, viewers) => {
    const made = box();
    const {as, ids, peerOf, post, seen} = made;
    as('ann', 'contacts.editCloseFriends', {id: [ids.bob]});
    // for nobody at first: rules that change nothing are refused
    post('ann', {privacy: []});
    const own = as('ann', 'stories.editStory', {peer: peerOf('ann', 'ann'), id: 1, privacy_rules: rules(made)}).updates[0].story;
    expect(own.pFlags).toMatchObject({[flag]: true});
    expect(own.privacy).toHaveLength(rules(made).length);
    for(const name of ['bob', 'cat', 'dan']) {
      expect(seen(name, 'ann'), name).toEqual(viewers.includes(name) ? [1] : []);
      expect(as(name, 'stories.getStoriesByID', {peer: peerOf(name, 'ann'), id: [1]}).stories, name).toHaveLength(+viewers.includes(name));
    }
  });

  it('takes the story away from who may see it no more, and gives it to who may now', () => {
    const {ids, open, peerOf, post, userOf} = box();
    post('ann', {privacy: [{_: 'privacyValueAllowUsers', users: [ids.bob]}]});
    const ann = open('ann'), bob = open('bob'), cat = open('cat');
    const edit = {peer: peerOf('ann', 'ann'), id: 1, privacy_rules: [{_: 'inputPrivacyValueAllowUsers', users: [userOf('ann', 'cat')]}]};
    const answer = call(ann.session, 'stories.editStory', edit);
    expect(answer.updates).toMatchObject([{_: 'updateStory', story: {_: 'storyItem', id: 1, privacy: [{_: 'privacyValueAllowUsers'}]}}]);
    expect(bob.pushed).toMatchObject([{_: 'updateStory', story: {_: 'storyItemDeleted', id: 1}}]);
    expect(cat.pushed).toMatchObject([{_: 'updateStory', story: {_: 'storyItem', id: 1}}]);
    expect(() => call(ann.session, 'stories.editStory', edit)).toThrow('STORY_NOT_MODIFIED');
  });
});

describe('the life of a story', () => {
  it('leaves the active ones when it expires, and stays where it was pinned and in the archive', () => {
    const {as, peerOf, post, seen, wait} = box();
    post('ann', {pinned: true});
    post('ann');
    expect(seen('bob', 'ann')).toEqual([1, 2]);
    wait(DAY);
    expect(seen('bob', 'ann')).toEqual([]);
    const peer = peerOf('bob', 'ann');
    expect(as('bob', 'stories.getStoriesByID', {peer, id: [1, 2]}).stories).toMatchObject([{id: 1}]);
    expect(as('bob', 'stories.getPinnedStories', {peer, offset_id: 0, limit: 10})).toMatchObject({count: 1, stories: [{id: 1}]});
    const own = {peer: peerOf('ann', 'ann'), offset_id: 0, limit: 10};
    expect(as('ann', 'stories.getStoriesArchive', own)).toMatchObject({count: 2, stories: [{id: 2}, {id: 1}]});
    expect(() => as('bob', 'stories.getStoriesArchive', {...own, peer})).toThrow('PEER_ID_INVALID');
    expect(as('bob', 'stories.getPeerMaxIDs', {id: [peer]})).toEqual([{_: 'recentStory', pFlags: {}}]);
  });

  it('gives the pinned ones and the archive by pages, the newest first', () => {
    const {as, peerOf, post} = box();
    for(let i = 0; i < 5; ++i) post('ann', {pinned: true});
    for(const method of ['stories.getPinnedStories', 'stories.getStoriesArchive']) {
      const page = (offset_id: number) => {
        const {count, stories} = as('ann', method, {peer: peerOf('ann', 'ann'), offset_id, limit: 2});
        return [count, ...stories.map(({id}: any) => id)];
      };
      expect([page(0), page(4), page(2), page(1)], method).toEqual([[5, 5, 4], [5, 3, 2], [5, 1], [5]]);
    }
  });

  it('tells the other sessions what one has pinned, edited and deleted', () => {
    const {open, peerOf, post} = box();
    post('ann');
    const ann = open('ann'), second = open('ann'), bob = open('bob');
    const peer = peerOf('ann', 'ann');
    expect(call(ann.session, 'stories.togglePinned', {peer, id: [1, 9], pinned: true})).toEqual([1]);
    expect(call(ann.session, 'stories.editStory', {peer, id: 1, caption: 'New'}).updates).toMatchObject([{story: {caption: 'New', pFlags: {edited: true, pinned: true}}}]);
    expect(call(ann.session, 'stories.deleteStories', {peer, id: [1, 9]})).toEqual([1]);
    for(const {pushed} of [second, bob]) {
      expect(pushed).toMatchObject([
        {_: 'updateStory', story: {id: 1, pFlags: {pinned: true}}}, {_: 'updateStory', story: {id: 1, caption: 'New'}},
        {_: 'updateStory', story: {_: 'storyItemDeleted', id: 1}}
      ]);
    }
    expect(() => call(ann.session, 'stories.editStory', {peer, id: 1, caption: 'x'})).toThrow('STORY_ID_INVALID');
  });

  it('gives who was away the same updates in the difference', () => {
    const {as, open, peerOf, post, server, ids, wait} = box();
    // past the second the channel was made in: its own changes would be in the difference too
    wait(1);
    const online = open('bob'), {pts, date, qts} = call(server.connect(ids.bob), 'updates.getState');
    post('ann');
    post('ann');
    as('ann', 'stories.deleteStories', {peer: peerOf('ann', 'ann'), id: [1]});
    as('bob', 'stories.readStories', {peer: peerOf('bob', 'ann'), max_id: 2});
    const missed = as('bob', 'updates.getDifference', {pts, date, qts}).other_updates;
    expect(missed).toHaveLength(4);
    expect(missed).toEqual(online.pushed);
  });
});

describe('the feed', () => {
  const peersOf = ({peer_stories: list}: any) => list.map(({peer}: any) => peer.user_id ?? peer.channel_id);

  it('has oneself first, then the unread ones, the latest first, of the contacts and the channels joined', () => {
    const {as, ids, peerOf, post, wait} = box();
    for(const name of ['eve', 'cat', 'news', 'dan', 'ann', 'bob']) {
      post(name);
      wait(1);
    }
    as('bob', 'stories.readStories', {peer: peerOf('bob', 'news'), max_id: 1});
    const feed = as('bob', 'stories.getAllStories');
    expect(feed.count).toBe(5);
    expect(peersOf(feed)).toEqual([ids.bob, ids.ann, ids.cat, ids.eve, ids.news]);
    expect(feed.peer_stories[4].max_read_id).toBe(1);
  });

  it('is read page after page by its state, and not given again unless something is new', () => {
    const {as, ids, peerOf, post, world} = box();
    storiesOf(world).feedPageSize = 2;
    ['eve', 'cat', 'ann'].forEach((name) => post(name));
    const first = as('bob', 'stories.getAllStories');
    expect(first).toMatchObject({_: 'stories.allStories', count: 3, pFlags: {has_more: true}});
    const second = as('bob', 'stories.getAllStories', {next: true, state: first.state});
    expect(second.pFlags).toEqual({});
    expect([...peersOf(first), ...peersOf(second)].sort()).toEqual([ids.ann, ids.cat, ids.eve].sort());

    const again = () => as('bob', 'stories.getAllStories', {state: second.state});
    expect(again()).toMatchObject({_: 'stories.allStoriesNotModified', state: second.state});
    as('bob', 'stories.readStories', {peer: peerOf('bob', 'cat'), max_id: 1});
    expect(again()._).toBe('stories.allStories');
  });

  it('does not say "not modified" of what has changed between two pages', () => {
    const {as, post, world} = box();
    storiesOf(world).feedPageSize = 1;
    ['cat', 'ann'].forEach((name) => post(name));
    const first = as('bob', 'stories.getAllStories');
    post('ann');
    const second = as('bob', 'stories.getAllStories', {next: true, state: first.state});
    expect(as('bob', 'stories.getAllStories', {state: second.state})._).toBe('stories.allStories');
  });

  it('gives some of the stories by the id and the dates alone', () => {
    const {as, peerOf, post} = box();
    for(let i = 0; i < 3; ++i) post('ann');
    as('bob', 'stories.readStories', {peer: peerOf('bob', 'ann'), max_id: 1});
    const [{stories}] = as('bob', 'stories.getAllStories').peer_stories;
    // the first unread one is opened at once, so it is whole; which others are is for the server to choose
    expect(stories.map(({id}: any) => id)).toEqual([1, 2, 3]);
    expect(stories[1]._).toBe('storyItem');
    const skipped = stories.filter(({_}: any) => _ === 'storyItemSkipped');
    expect(skipped.length).toBeGreaterThan(0);
    for(const story of skipped) expect(story).toMatchObject({date: START, expire_date: START + DAY});
    expect(as('bob', 'stories.getStoriesByID', {peer: peerOf('bob', 'ann'), id: [3]}).stories).toMatchObject([{_: 'storyItem', id: 3}]);
  });

  it('keeps the hidden peers in a list of their own', () => {
    const {as, ids, peerOf, post, world} = box();
    ['cat', 'ann'].forEach((name) => post(name));
    as('bob', 'stories.togglePeerStoriesHidden', {peer: peerOf('bob', 'cat'), hidden: true});
    expect(peersOf(as('bob', 'stories.getAllStories'))).toEqual([ids.ann]);
    expect(peersOf(as('bob', 'stories.getAllStories', {hidden: true}))).toEqual([ids.cat]);
    expect(world.renderUser(ids.bob, ids.cat)).toMatchObject({pFlags: {stories_hidden: true}, stories_max_id: {max_id: 1}});
    as('bob', 'stories.togglePeerStoriesHidden', {peer: peerOf('bob', 'cat'), hidden: false});
    expect(peersOf(as('bob', 'stories.getAllStories', {hidden: true}))).toEqual([]);
  });
});

describe('viewers', () => {
  it('reads up to a story: tells one\'s other sessions, and the author finds the view', () => {
    const {as, ids, open, peerOf, post} = box();
    for(let i = 0; i < 3; ++i) post('ann');
    const bob = open('bob'), second = open('bob'), ann = open('ann'), peer = peerOf('bob', 'ann');
    expect(call(bob.session, 'stories.readStories', {peer, max_id: 2})).toEqual([1, 2]);
    expect(call(bob.session, 'stories.readStories', {peer, max_id: 1})).toEqual([]);
    expect(bob.pushed).toEqual([]);
    expect(second.pushed).toEqual([{_: 'updateReadStories', peer: {_: 'peerUser', user_id: ids.ann}, max_id: 2}]);
    expect(ann.pushed).toEqual([]);
    expect(as('bob', 'stories.getPeerStories', {peer}).stories.max_read_id).toBe(2);
    expect(as('bob', 'stories.getAllReadPeerStories').updates).toMatchObject([{_: 'updateReadStories', max_id: 2}]);
    expect(as('ann', 'stories.getStoriesViews', {peer: peerOf('ann', 'ann'), id: [3, 1]})).toMatchObject({
      views: [{views_count: 0}, {views_count: 1, recent_viewers: [ids.bob]}], users: [{id: ids.bob}]
    });
    expect(() => as('bob', 'stories.readStories', {peer: peerOf('bob', 'dan'), max_id: 1})).toThrow('STORIES_NEVER_CREATED');
  });

  it('counts a viewer once, and the author never', () => {
    const {as, peerOf, post} = box();
    post('ann');
    for(const name of ['bob', 'bob', 'cat', 'ann']) as(name, 'stories.incrementStoryViews', {peer: peerOf(name, 'ann'), id: [1]});
    expect(as('ann', 'stories.getStoriesViews', {peer: peerOf('ann', 'ann'), id: [1]}).views[0].views_count).toBe(2);
  });

  it('lists them by pages, the newest or the ones with a reaction first', () => {
    const {as, ids, peerOf, post, wait} = box();
    post('ann');
    for(const name of ['bob', 'cat', 'dan']) {
      as(name, 'stories.incrementStoryViews', {peer: peerOf(name, 'ann'), id: [1]});
      wait(1);
    }
    as('bob', 'stories.sendReaction', {peer: peerOf('bob', 'ann'), story_id: 1, reaction: HEART});
    const list = (more = {}) => as('ann', 'stories.getStoryViewsList', {peer: peerOf('ann', 'ann'), id: 1, offset: '', limit: 10, ...more});
    const names = ({views}: any) => views.map(({user_id: id}: any) => id);
    expect(names(list())).toEqual([ids.dan, ids.cat, ids.bob]);
    expect(names(list({just_contacts: true}))).toEqual([ids.cat, ids.bob]);
    expect(names(list({q: 'da'}))).toEqual([ids.dan]);

    const first = list({reactions_first: true, limit: 2});
    expect(first).toMatchObject({count: 3, views_count: 3, reactions_count: 1, views: [{user_id: ids.bob, reaction: HEART}, {user_id: ids.dan}]});
    // somebody new comes before the second page
    as('eve', 'stories.incrementStoryViews', {peer: peerOf('eve', 'ann'), id: [1]});
    const second = list({reactions_first: true, limit: 2, offset: first.next_offset});
    expect(names(second)).toEqual([ids.cat]);
    expect(second).not.toHaveProperty('next_offset');
    expect(() => as('bob', 'stories.getStoryViewsList', {peer: peerOf('bob', 'ann'), id: 1, offset: '', limit: 10})).toThrow('PEER_ID_INVALID');
  });

  it('forgets their names a day after the end, but not the number of them, unless the author has Premium', () => {
    const {as, peerOf, post, wait} = box();
    for(const name of ['ann', 'cat']) {
      post(name);
      as('bob', 'stories.incrementStoryViews', {peer: peerOf('bob', name), id: [1]});
    }
    const views = (name: string) => as(name, 'stories.getStoriesViews', {peer: peerOf(name, name), id: [1]}).views[0];
    wait(2 * DAY - 1);
    expect(views('cat').pFlags).toEqual({has_viewers: true});
    wait(1);
    expect(views('cat')).toMatchObject({pFlags: {}, views_count: 1});
    expect(as('cat', 'stories.getStoryViewsList', {peer: peerOf('cat', 'cat'), id: 1, offset: '', limit: 10})).toMatchObject({count: 0, views_count: 1});
    expect(views('ann').pFlags).toEqual({has_viewers: true});
  });
});

describe('reactions', () => {
  it('go to one\'s own sessions and to the author', () => {
    const {as, ids, open, peerOf, post} = box();
    post('ann');
    const bob = open('bob'), second = open('bob'), ann = open('ann'), cat = open('cat'), peer = peerOf('bob', 'ann');
    const react = (reaction: any) => call(bob.session, 'stories.sendReaction', {peer, story_id: 1, reaction}).updates;
    const sent = (reaction: any) => ({_: 'updateSentStoryReaction', peer: {_: 'peerUser', user_id: ids.ann}, story_id: 1, reaction});
    const got = (reaction: any) => ({_: 'updateNewStoryReaction', story_id: 1, peer: {_: 'peerUser', user_id: ids.bob}, reaction});
    expect(react(HEART)).toEqual([sent(HEART)]);
    expect(react(FIRE)).toEqual([sent(FIRE)]);
    expect(second.pushed).toEqual([sent(HEART), sent(FIRE)]);
    expect(ann.pushed).toEqual([got(HEART), got(FIRE)]);
    expect([...bob.pushed, ...cat.pushed]).toEqual([]);

    const views = () => as('ann', 'stories.getStoriesViews', {peer: peerOf('ann', 'ann'), id: [1]}).views[0];
    expect(views()).toMatchObject({views_count: 1, reactions_count: 1, reactions: [{reaction: FIRE, count: 1}]});
    expect(as('bob', 'stories.getPeerStories', {peer}).stories.stories[0].sent_reaction).toEqual(FIRE);
    react({_: 'reactionEmpty'});
    expect(views()).toMatchObject({views_count: 1, reactions_count: 0});
    expect(ann.pushed).toHaveLength(2);
  });
});

it('a channel\'s stories are for its admins with the right to them', () => {
  const {as, ids, peerOf, post, userOf} = box();
  const news = peerOf('bob', 'news');
  const promote = (...rights: string[]) => as('ann', 'channels.editAdmin', {
    channel: {...peerOf('ann', 'news'), _: 'inputChannel'}, user_id: userOf('ann', 'bob'),
    admin_rights: {_: 'chatAdminRights', pFlags: Object.fromEntries(rights.map((right) => [right, true]))}
  });
  post('news');
  post('news', {fromId: ids.bob});
  promote('invite_users');
  expect(() => as('bob', 'stories.deleteStories', {peer: news, id: [2]})).toThrow('CHAT_ADMIN_REQUIRED');
  promote('post_stories');
  expect(() => as('bob', 'stories.deleteStories', {peer: news, id: [1]})).toThrow('CHAT_ADMIN_REQUIRED');
  expect(() => as('bob', 'stories.togglePinned', {peer: news, id: [2], pinned: true})).toThrow('CHAT_ADMIN_REQUIRED');
  // one's own needs no more than the right to post
  expect(as('bob', 'stories.deleteStories', {peer: news, id: [2]})).toEqual([2]);
  promote('delete_stories');
  expect(as('bob', 'stories.deleteStories', {peer: news, id: [1]})).toEqual([1]);
});
