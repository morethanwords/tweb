import type {Scenario} from '../index.ts';

const scenario: Scenario = {
  users: {
    alice: {phone: '+9996620001', username: 'alice', contacts: ['bob', 'carol']},
    bob: {phone: '+9996620002', username: 'bob', contacts: ['alice']},
    carol: {phone: '+9996620003', contacts: ['alice']}
  },
  groups: {trip: {title: 'Trip', creator: 'carol', members: ['alice', 'bob']}},
  channels: {
    news: {title: 'Box News', username: 'boxnews', creator: 'bob', members: ['alice', 'carol'], broadcast: true},
    team: {title: 'Team', creator: 'alice', members: ['bob', 'carol'], forum: true, topics: {design: {}, releases: {pinned: true}}}
  },
  messages: [
    {from: 'bob', to: 'news', text: 'A Telegram of our own'},
    {from: 'carol', to: 'team', topic: 'design', text: 'New icons are ready'},
    {from: 'bob', to: 'team', topic: 'releases', text: 'Shipping on Friday'},
    {from: 'carol', to: 'trip', text: 'The tickets are here', pinned: true},
    {from: 'bob', to: 'trip', text: 'Great!', replyTo: 'The tickets are here'},
    {from: 'alice', to: 'bob', text: 'Shall we?'},
    {from: 'bob', to: 'alice', text: 'At seven'}
  ],
  read: {alice: ['news']},
  pinnedDialogs: {alice: ['trip']}
};

export default scenario;
