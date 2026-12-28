const mocks = vi.hoisted(() => ({
  popups: [] as {options: any, resolve: () => void, reject: () => void}[],
  toastNew: vi.fn(),
  openUsername: vi.fn(),
  isLeaving: vi.fn(() => false)
}));

vi.mock('@components/confirmationPopup', () => ({
  default: (options: any) => new Promise<void>((resolve, reject) => {
    mocks.popups.push({options, resolve, reject});
  })
}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => 'Alice'}));
vi.mock('@components/wrappers/wrapDuration', () => ({wrapSlowModeLeftDuration: (time: number) => time}));
vi.mock('@lib/accounts/getCurrentAccount', () => ({getAccountSession: () => 1, isSessionLeaving: mocks.isLeaving}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {appImManager: {openUsername: mocks.openUsername}}
}));

import showSendError from '@components/showSendError';

const refuse = (type?: string) => showSendError({peerId: -1 as PeerId, error: {type} as ApiError});
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async() => {
  mocks.popups.splice(0).forEach(({reject}) => reject());
  await settle();
  vi.clearAllMocks();
});

test.each([
  ['PEER_FLOOD', 'SendError.MutualContactsOnly'],
  ['USER_BANNED_IN_CHANNEL', 'SendError.PublicGroups']
])('%s is explained and leads to @spambot only when asked to', async(type, descriptionLangKey) => {
  refuse(type);
  expect(mocks.popups).toHaveLength(1);
  expect(mocks.popups[0].options.descriptionLangKey).toBe(descriptionLangKey);
  mocks.popups[0].reject();
  await settle();
  expect(mocks.openUsername).not.toHaveBeenCalled();

  refuse(type);
  mocks.popups[1].resolve();
  await settle();
  expect(mocks.openUsername).toHaveBeenCalledExactlyOnceWith({userName: 'spambot'});
});

test.each(['PEER_FLOOD', 'SLOWMODE_WAIT_30'])('an album refused with %s is explained once, a later message again', async(type) => {
  for(let i = 0; i < 3; ++i) refuse(type);
  expect(mocks.popups).toHaveLength(1);

  mocks.popups[0].reject();
  await settle();
  refuse(type);
  expect(mocks.popups).toHaveLength(2);
});

test.each([
  ['SCHEDULE_TOO_MUCH', 'SendError.ScheduledLimit'],
  ['CHAT_SEND_PLAIN_FORBIDDEN', 'GlobalSendMessageRestricted'],
  ['CHAT_SEND_PHOTOS_FORBIDDEN', 'GlobalAttachPhotoRestricted'],
  ['CHAT_SEND_VIDEOS_FORBIDDEN', 'GlobalAttachVideoRestricted'],
  ['CHAT_SEND_ROUNDVIDEOS_FORBIDDEN', 'GlobalAttachRoundRestricted'],
  ['CHAT_SEND_DOCS_FORBIDDEN', 'GlobalAttachDocumentsRestricted'],
  ['CHAT_SEND_VOICES_FORBIDDEN', 'GlobalAttachVoiceRestricted'],
  ['CHAT_SEND_AUDIOS_FORBIDDEN', 'GlobalAttachAudioRestricted'],
  ['CHAT_SEND_STICKERS_FORBIDDEN', 'GlobalAttachStickersRestricted'],
  ['CHAT_SEND_GIFS_FORBIDDEN', 'GlobalAttachGifRestricted'],
  ['CHAT_SEND_POLL_FORBIDDEN', 'ErrorSendRestrictedPollsAll']
])('%s is told as %s', async(type, langPackKey) => {
  expect(await refuse(type)).toBe(true);
  expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey});
});

test('someone who takes no voice messages is named', async() => {
  await refuse('VOICE_MESSAGES_FORBIDDEN');
  expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({
    langPackKey: 'Chat.SendVoice.PrivacyError',
    langPackArguments: ['Alice']
  });
});

test('nothing is said of an account being left', async() => {
  mocks.isLeaving.mockReturnValueOnce(true);
  await refuse('PEER_FLOOD');
  expect(mocks.popups).toHaveLength(0);

  mocks.isLeaving.mockReturnValueOnce(false).mockReturnValueOnce(true);
  await refuse('VOICE_MESSAGES_FORBIDDEN');
  expect(mocks.toastNew).not.toHaveBeenCalled();
});

test.each([undefined, 'UPLOAD_CANCELED', 'MEDIA_EMPTY'])('nothing is said of %s', async(type) => {
  expect(await refuse(type)).toBe(false);
  expect(mocks.popups).toHaveLength(0);
  expect(mocks.toastNew).not.toHaveBeenCalled();
});

test('slow mode tells how long is left', () => {
  refuse('SLOWMODE_WAIT_30');
  expect(mocks.popups[0].options).toMatchObject({descriptionLangKey: 'SlowModeHint', descriptionLangArgs: [30]});
});
