import {SERVICE_PEER_ID} from '@appManagers/constants';

/**
 * The pictures of a signed-in walk go to translators, so nobody of the account's is on them: the names, texts, phones
 * and photos of what the server sends are replaced as it arrives in the worker, before anything of the app sees them.
 */
const PEOPLE = [
  'Alice Anderson', 'Bob Brown', 'Clara Novak', 'David Miller', 'Emma Wilson', 'Felix Weber', 'Grace Lee', 'Henry Clark',
  'Irene Costa', 'Jack Turner', 'Kate Murphy', 'Leo Rossi', 'Maria Silva', 'Noah Baker', 'Olivia Reed', 'Paul Meyer',
  'Rosa Garcia', 'Sam Cooper', 'Tina Holm', 'Victor Lang', 'Wendy Shaw', 'Yan Kovar', 'Zoe Hart', 'Adam Ford',
  'Bella Moore', 'Carl Jensen', 'Diana Frost', 'Erik Lund', 'Fiona Gray', 'George Hill'
];
const GROUPS = [
  'Weekend Hikes', 'Family', 'Design Team', 'Chess Club', 'Cooking Together', 'Movie Night', 'City Runners', 'Study Group',
  'Garden Friends', 'Board Games', 'Language Exchange', 'Photo Walks', 'Road Trip', 'Choir', 'Neighbors', 'Cycling Club'
];
const CHANNELS = [
  'Daily Science', 'Good News', 'Music Weekly', 'Tech Digest', 'Art Every Day', 'Space News', 'World Recipes', 'City Guide',
  'Book Reviews', 'Nature Photos', 'History Facts', 'Morning Coffee', 'Film Notes', 'Health Tips', 'Weather Today', 'Sports Daily'
];
const BOTS = ['Weather Bot', 'Quiz Bot', 'Reminder Bot', 'Recipe Bot', 'Music Bot', 'Dictionary Bot', 'Trivia Bot', 'Calendar Bot', 'Ticket Bot', 'Notes Bot'];
const TOPICS = ['Questions', 'Ideas', 'Events', 'Photos', 'Announcements', 'Travel', 'Music', 'Books'];
const PACKS = ['Happy Cats', 'Good Morning', 'Party Time', 'Little Bears', 'Rainy Days', 'Space Trip', 'Tasty Food', 'Sunny Garden'];
const FOLDERS = ['Work', 'Family', 'Study', 'Travel', 'News', 'Hobbies', 'Unread', 'Personal'];
export const LINES = [
  'See you at the station at six.', 'Thanks, that helps a lot!', 'I will bring the tickets.', 'The museum is open all weekend.',
  'How was the trip?', 'Great photo!', 'Let\'s meet on Saturday.', 'The new recipe turned out well.', 'Can you call me later?',
  'Good morning, everyone!', 'The train leaves in an hour.', 'I found the book you asked about.', 'What time works for you?',
  'The concert was wonderful.', 'Happy to help.', 'Rain is expected tomorrow.'
];
export const ABOUT_USER = 'Always looking for a new trail.';
export const ABOUT_CHAT = 'Everything about our next meeting.';
export const INVITE_LINK = 'https://t.me/+AbCdEfGhIjKlMnOp';
const OPTIONS = ['Mountains', 'Lake', 'City', 'Museum', 'Beach', 'Forest'];
const TASKS = ['Tickets', 'Passport', 'Warm sweater', 'Camera', 'Snacks', 'Umbrella'];
/** The two chats the walks own, by the names they have on the server */
export const KEPT_TITLES: {[title: string]: string} = {'LangShots group': 'Book Club', 'LangShots channel': 'Travel Notes'};
const PHOTO_FIELDS = ['profile_photo', 'personal_photo', 'fallback_photo'];

export const knownChannels = new Map<string, any>();
export const knownUsers = new Map<string, any>();

const given = new Map<string, string>();
const counts = new Map<string[], number>();
function nameOf(list: string[], id: string | number) {
  const key = list[0] + id;
  let name = given.get(key);
  if(!name) {
    const n = counts.get(list) || 0;
    counts.set(list, n + 1);
    name = list[n % list.length] + (n >= list.length ? ' ' + (Math.floor(n / list.length) + 1) : '');
    given.set(key, name);
  }
  return name;
}

const lineOf = (id: any) => LINES[Math.abs(Number(id) || 0) % LINES.length];
// * texts nobody of the account's wrote: ours, and Telegram's own
const kept = new WeakSet<object>();
const text = (value: string) => {
  const object = {_: 'textWithEntities', text: value, entities: [] as any[]};
  kept.add(object);
  return object;
};

// * of a file that is somebody's: it goes into the file's location, and stays with the file in the app's storage, which a restarted worker reads from
const MASKED_HASH = '0';
const MASKED_IMAGE_HASH = '1';
const telegramsFiles = new Set<string>();
const keepFiles = (documents: any[]) => documents.forEach((document) => document && telegramsFiles.add('' + document.id));
// * vectors: a sticker that is a picture or a video may be somebody's photo
const isDrawn = ({mime_type}: any) => mime_type === 'application/x-tgsticker' || mime_type === 'application/x-tgwallpattern';
const isSticker = ({attributes}: any) => attributes?.some(({_}: any) => _ === 'documentAttributeSticker' || _ === 'documentAttributeCustomEmoji');
// * the sizes that hold the picture itself
const withoutInline = (sizes: any[] | undefined) => sizes?.filter(({_}) => !['photoStrippedSize', 'photoCachedSize', 'photoPathSize'].includes(_));

// * nothing stays nothing: a screen without a balance is another screen
const hideAmount = (balance: any) => {
  if(+balance.amount) balance.amount = balance._ === 'starsTonAmount' ? '2500000000' : 1250;
  if(balance.nanos) balance.nanos = 0;
};

function rename(peer: any, name: string) {
  const slug = name.toLowerCase().replace(/\W+/g, '_');
  if(peer.username) peer.username = slug;
  peer.usernames?.forEach((username: any, i: number) => username.username = slug + (i ? '_' + (i + 1) : ''));
}

const HANDLERS: {[type: string]: (object: any) => void} = {
  user: (user) => {
    if(user.id == SERVICE_PEER_ID || user.username?.toLowerCase() === 'botfather') return;
    delete user.photo;
    delete user.pFlags?.has_photo;
    if(user.pFlags?.deleted) return;
    const name = user.pFlags?.self ? 'Alex Morgan' : nameOf(user.pFlags?.bot ? BOTS : PEOPLE, user.id);
    const [first, ...last] = user.pFlags?.bot ? [name] : name.split(' ');
    user.first_name = first;
    if(last.length) user.last_name = last.join(' ');
    else delete user.last_name;
    if(user.phone) user.phone = '1202555' + String(100 + given.size % 100).padStart(4, '0');
    rename(user, name);
    if(!(user.pFlags?.min && knownUsers.has('' + user.id))) knownUsers.set('' + user.id, user);
  },
  updateUserName: (update) => {
    const known = knownUsers.get('' + update.user_id);
    const [first, ...last] = nameOf(PEOPLE, update.user_id).split(' ');
    update.first_name = known?.first_name ?? first;
    update.last_name = known ? known.last_name ?? '' : last.join(' ');
    update.usernames = known?.usernames ?? [];
  },
  updateUserPhone: (update) => {
    update.phone = '12025550100';
  },
  updateServiceNotification: (update) => {
    update.message = LINES[9];
    update.entities = [];
  },
  updateShortMessage: (update) => {
    update.message = lineOf(update.id);
    delete update.entities;
  },
  userFull: (full) => {
    if(full.about) full.about = ABOUT_USER;
    PHOTO_FIELDS.forEach((field) => delete full[field]);
    delete full.note;
    delete full.birthday;
    if(full.business_location) full.business_location.address = '10 Market Street, London';
  },
  chatFull: (full) => {
    if(full.about) full.about = ABOUT_CHAT;
    if(full.chat_photo) full.chat_photo = {_: 'photoEmpty', id: '0'};
  },
  textWithEntities: (object) => {
    if(kept.has(object)) return;
    object.text = lineOf(object.text.length);
    object.entities = [];
  },
  pendingSuggestion: ({title, description}) => [title, description].forEach((object) => kept.add(object)),
  botVerification: ({description}) => kept.add(description),
  photo: (photo) => {
    photo.sizes = withoutInline(photo.sizes);
    delete photo.video_sizes;
  },
  document: (document) => {
    if(telegramsFiles.has('' + document.id) || isDrawn(document)) return;
    // * the picture that stands in for it does not play
    if(document.mime_type === 'video/webm' && isSticker(document)) {
      document.mime_type = 'image/webp';
      document.attributes = document.attributes.filter(({_}: any) => _ !== 'documentAttributeVideo');
    }

    document.access_hash = document.mime_type?.startsWith('image/') ? MASKED_IMAGE_HASH : MASKED_HASH;
    if(document.thumbs) document.thumbs = withoutInline(document.thumbs);
    delete document.video_thumbs;
  },
  'help.premiumPromo': ({videos}) => keepFiles(videos),
  stickerSet: (set) => {
    if(set.pFlags.official) return;
    set.title = nameOf(PACKS, set.id);
    set.short_name = set.title.replace(/\W+/g, '');
  },
  savedReactionTag: (tag) => {
    if(tag.title) tag.title = 'Ideas';
  },
  botMenuButton: (button) => {
    button.text = 'Open App';
  },
  contactBirthday: ({birthday}) => {
    [birthday.day, birthday.month] = [12, 4];
    delete birthday.year;
  },
  'payments.starsStatus': ({balance}) => hideAmount(balance),
  updateStarsBalance: ({balance}) => hideAmount(balance),
  starsRevenueStatus: (status) => [status.current_balance, status.available_balance, status.overall_revenue].forEach(hideAmount),
  walletState: (state) => {
    if(+state.balance) state.balance = '12500000000';
  },
  availableReaction: (reaction) => keepFiles(Object.values(reaction)),
  attachMenuBotIcon: ({icon}) => keepFiles([icon]),
  wallPaper: ({pFlags, document}) => {
    if(pFlags.default || pFlags.pattern) keepFiles([document]);
  },
  messageExtendedMediaPreview: (preview) => {
    delete preview.thumb;
  },
  message: (message) => {
    // * a widget and a rich message are pages of somebody's own: a line of text stands in for them
    const isPage = message.rich_message || message.media?._ === 'messageMediaWidget';
    if(isPage) {
      delete message.rich_message;
      delete message.media;
      delete message.reply_markup;
    }

    if(message.message || isPage) {
      message.message = lineOf(message.id);
      delete message.entities;
    }
    delete message.post_author;
    if(message.from_rank) delete message.from_rank;
    message.reply_markup?.rows?.forEach(({buttons}: any) => buttons.forEach((button: any, i: number) => button.text = OPTIONS[i % OPTIONS.length]));
  },
  todoList: (list) => {
    list.title = text('Packing list');
    list.list.forEach((item: any, i: number) => item.title = text(TASKS[i % TASKS.length]));
  },
  game: (game) => {
    game.title = 'Space Race';
    game.description = 'Reach the farthest planet.';
  },
  messageMediaInvoice: (invoice) => {
    invoice.title = 'Concert ticket';
    invoice.description = 'One seat, any row.';
  },
  geoPoint: (point) => {
    [point.lat, point.long] = [51.5055, -0.0754];
  },
  messageMediaVenue: (venue) => {
    venue.title = 'City Museum';
    venue.address = '10 Market Street, London';
  },
  storyAlbum: (album) => {
    album.title = 'Summer';
  },
  starGiftCollection: (collection) => {
    collection.title = 'Favorites';
  },
  aiComposeTone: (tone) => {
    if(!tone.pFlags.creator) return;
    tone.title = 'Postcard';
    if(tone.prompt) tone.prompt = 'Write as on a postcard from a trip.';
  },
  messageReplyHeader: (header) => {
    if(header.quote_text) header.quote_text = LINES[1];
    delete header.quote_entities;
  },
  messageFwdHeader: (header) => {
    if(header.from_name) header.from_name = PEOPLE[3];
    delete header.post_author;
  },
  webPage: (page) => {
    page.url = 'https://telegram.org/';
    page.display_url = 'telegram.org';
    page.site_name = 'Telegram';
    page.title = 'Telegram Messenger';
    page.description = 'Fast and secure messaging for every device.';
    ['author', 'photo', 'document', 'cached_page', 'attributes'].forEach((field) => delete page[field]);
  },
  draftMessage: (draft) => {
    if(draft.message || draft.rich_message) draft.message = LINES[2];
    ['entities', 'rich_message', 'media'].forEach((field) => delete draft[field]);
  },
  documentAttributeFilename: (attribute) => {
    // * the app tells an animated or a video sticker by its file's name
    if(/^(AnimatedSticker\.tgs|sticker\.\w+)$/i.test(attribute.file_name)) return;
    attribute.file_name = 'Document' + (/\.\w{1,5}$/.exec(attribute.file_name)?.[0] ?? '');
  },
  documentAttributeAudio: (attribute) => {
    if(attribute.title) attribute.title = 'Morning Song';
    if(attribute.performer) attribute.performer = 'City Choir';
  },
  messageMediaContact: (contact) => {
    [contact.first_name, contact.last_name] = PEOPLE[4].split(' ');
    contact.phone_number = '12025550177';
    contact.vcard = '';
  },
  poll: (poll) => {
    poll.question = text('Where should we go this weekend?');
    poll.answers?.forEach((answer: any, i: number) => answer.text = text(OPTIONS[i % OPTIONS.length]));
  },
  pollResults: (results) => {
    if(results.solution) results.solution = LINES[3];
    delete results.solution_entities;
  },
  forumTopic: (topic) => {
    topic.title = topic.id === 1 ? 'General' : nameOf(TOPICS, topic.id);
  },
  storyItem: (story) => {
    if(story.caption) story.caption = lineOf(story.id);
    delete story.entities;
  },
  dialogFilter: (filter) => {
    filter.title = text(nameOf(FOLDERS, filter.id));
  },
  botInfo: (info) => {
    if(info.description) info.description = 'This bot helps you plan your day.';
    delete info.description_photo;
    delete info.description_document;
  },
  'bots.botInfo': (info) => {
    info.name = 'Music Bot';
    info.about = 'Finds a song for every mood.';
    info.description = 'This bot helps you plan your day.';
  },
  authorization: (authorization) => {
    authorization.ip = '192.0.2.1';
    authorization.country = 'United Kingdom';
    authorization.region = 'London';
  },
  webAuthorization: (authorization) => {
    authorization.ip = '192.0.2.1';
    authorization.region = 'London, United Kingdom';
    authorization.domain = 'example.com';
  },
  'account.password': (password) => {
    if(password.login_email_pattern) password.login_email_pattern = 'al******@example.com';
    if(password.email_unconfirmed_pattern) password.email_unconfirmed_pattern = 'al******@example.com';
    if(password.hint) password.hint = 'My first pet';
  },
  businessIntro: (intro) => {
    if(intro.title) intro.title = 'Welcome!';
    if(intro.description) intro.description = 'Ask us anything, we reply within a day.';
  },
  businessChatLink: (link) => {
    link.link = 'https://t.me/m/AbCdEfGh';
    link.message = LINES[0];
    if(link.title) link.title = 'Orders';
    delete link.entities;
  },
  quickReply: (reply) => {
    if(!['hello', 'away'].includes(reply.shortcut)) reply.shortcut = 'thanks';
  },
  'photos.photos': (result) => {
    result.photos = [];
  },
  exportedChatlistInvite: (invite) => {
    if(invite.title) invite.title = 'For friends';
    invite.url = 'https://t.me/addlist/AbCdEfGhIjK';
  },
  businessWorkHours: (hours) => {
    hours.timezone_id = 'Europe/London';
  },
  chatInviteExported: (invite) => {
    if(invite.link) invite.link = INVITE_LINK;
    if(invite.title) invite.title = 'Invite for friends';
  }
};
HANDLERS.channelFull = HANDLERS.communityFull = HANDLERS.chatFull;
for(const type of ['messages.stickerSet', 'stickerSetCovered', 'stickerSetMultiCovered', 'stickerSetFullCovered']) {
  HANDLERS[type] = ({set, cover, covers = [], documents = []}) => {
    if(set.pFlags.official) keepFiles([cover, ...covers, ...documents]);
  };
}
HANDLERS.mediaAreaVenue = HANDLERS.messageMediaVenue;
for(const type of ['chatParticipant', 'chatParticipantCreator', 'chatParticipantAdmin', 'channelParticipant', 'channelParticipantSelf', 'channelParticipantCreator', 'channelParticipantAdmin']) {
  HANDLERS[type] = (participant) => {
    if(participant.rank) participant.rank = 'Organizer';
  };
}
HANDLERS.updateShortChatMessage = HANDLERS.updateShortMessage;
HANDLERS['photos.photosSlice'] = HANDLERS['photos.photos'];
HANDLERS.dialogFilterChatlist = HANDLERS.dialogFilter;
HANDLERS.chat = HANDLERS.channel = HANDLERS.chatForbidden = HANDLERS.channelForbidden = HANDLERS.community = (chat) => {
  const list = chat.pFlags?.broadcast ? CHANNELS : GROUPS;
  const title = KEPT_TITLES[chat.title] ?? (Object.values(KEPT_TITLES).includes(chat.title) ? chat.title : nameOf(list, chat.id));
  chat.title = title;
  if(chat.photo) chat.photo = {_: 'chatPhotoEmpty'};
  rename(chat, title);
  if(chat._ === 'channel' && !(chat.pFlags?.min && knownChannels.has('' + chat.id))) knownChannels.set('' + chat.id, chat);
};

export default function anonymize<T>(value: T): T {
  const seen = new Set<any>();
  const walk = (object: any) => {
    if(!object || typeof(object) !== 'object' || ArrayBuffer.isView(object) || object instanceof ArrayBuffer || seen.has(object)) return;
    seen.add(object);
    if(Array.isArray(object)) {
      object.forEach(walk);
      return;
    }

    const type: string = object._;
    if(type) {
      HANDLERS[type]?.(object);
      if(type.startsWith('messageAction')) {
        if(typeof(object.title) === 'string') object.title = object.title && 'Weekend Plans';
        if(typeof(object.message) === 'string') object.message = LINES[9];
        if(typeof(object.text) === 'string') object.text = OPTIONS[0];
        if(object.photo?._ === 'photo') object.photo = {_: 'photoEmpty', id: '0'};
      }
    }
    // * the test servers' count for a chat of saved messages
    if(object.count === 0x7FFFFFFF) object.count = 128;
    for(const key in object) walk(object[key]);
  };
  walk(value);
  return value;
}

// * eight pixels a side, blue to green
const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAWklEQVR4AQXBwW0DQBDEsPWof7g4t5KfDlDIz/f3F4Y344Xh4cLwZrwwPGwuvBkvDA+b4W7GC8PDZhguXhgeNsMw3sLwsBmG8W4uPGyGYbyb4Q6bYRjvZhj+Aw9LcLMF1tOTAAAAAElFTkSuQmCC';
const picture = Uint8Array.from(atob(PICTURE), (char) => char.charCodeAt(0));

/** What stands in for a picture of the account's people, or a map of where they are; nothing for Telegram's own files. A video comes empty. */
export function maskedFile(method: string, {location, offset}: any = {}) {
  const isWeb = method === 'upload.getWebFile';
  const isPhoto = isWeb || ['inputPhotoFileLocation', 'inputPeerPhotoFileLocation'].includes(location?._);
  const isImage = location?.access_hash === MASKED_IMAGE_HASH;
  const isDocument = location?._ === 'inputDocumentFileLocation' && (isImage || location.access_hash === MASKED_HASH);
  if((!isWeb && method !== 'upload.getFile') || (!isPhoto && !isDocument)) return;
  const bytes = offset || (isDocument && !isImage && !location.thumb_size) ? new Uint8Array() : picture.slice();
  const type = {_: 'storage.filePng'};
  return isWeb ?
    {_: 'upload.webFile', size: picture.length, mime_type: 'image/png', file_type: type, mtime: 0, bytes} :
    {_: 'upload.file', type, mtime: 0, bytes};
}
