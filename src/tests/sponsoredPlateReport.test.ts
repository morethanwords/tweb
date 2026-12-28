// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import {NULL_PEER_ID} from '@appManagers/constants';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  buttons: vi.fn((_options: {handleReportAd: () => void}): any[] => []),
  showAdReport: vi.fn()
}));
vi.mock('@components/chat/contextMenu', () => ({getSponsoredMessageButtons: mocks.buttons}));
vi.mock('@components/popups/reportAd', () => ({showAdReport: mocks.showAdReport}));
vi.mock('@helpers/dom/createContextMenu', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/photoTsx', () => ({default: (): undefined => undefined}));

let createChatSponsoredPlate: typeof import('@components/chat/topbarSponsored')['default'];
// * the plate's module graph wants the browser APIs jsdom lacks, and fetches, on import
beforeAll(async() => {
  stubComponentGlobals();
  createChatSponsoredPlate = (await import('@components/chat/topbarSponsored')).default;
}, 120_000);

const ad = {
  _: 'sponsoredMessage',
  pFlags: {can_report: true},
  random_id: new Uint8Array([1, 2, 3]),
  title: 'Title',
  message: 'Text',
  url: 'https://t.me/telegram',
  button_text: 'Open'
};

test('the ad over a bot\'s chat is told as seen, and leaves once reported or hidden', async() => {
  const viewSponsoredMessage = vi.fn(async() => true);
  const plate = createChatSponsoredPlate(
    {setFloating: vi.fn()} as any,
    {isBot: true} as any,
    {appMessagesManager: {
      getSponsoredMessage: async() => ({_: 'messages.sponsoredMessages', messages: [ad]}),
      viewSponsoredMessage
    }} as any
  );
  expect(viewSponsoredMessage).not.toHaveBeenCalled();
  plate.setPeerId((5 as UserId).toPeerId(false));
  await vi.waitFor(() => expect(plate.isVisible()).toBe(true));
  expect(viewSponsoredMessage).toHaveBeenCalledExactlyOnceWith(ad.random_id);

  mocks.buttons.mock.lastCall![0].handleReportAd();
  expect(plate.isVisible()).toBe(true);
  mocks.showAdReport.mock.lastCall![1]();
  expect(plate.isVisible()).toBe(false);
  plate.destroy();
});

test('no ad is asked for in a preview of the chat with a bot, where it would not be seen', async() => {
  const getSponsoredMessage = vi.fn(async() => ({_: 'messages.sponsoredMessagesEmpty'}));
  const plate = createChatSponsoredPlate(
    {setFloating: vi.fn()} as any,
    {isBot: true, isPreview: true} as any,
    {appMessagesManager: {getSponsoredMessage}} as any
  );
  plate.setPeerId((5 as UserId).toPeerId(false));
  await pause(0);
  expect(getSponsoredMessage).not.toHaveBeenCalled();
  plate.destroy();
});

test('an ad that comes once its chat is closed is neither shown nor told as seen; a late report leaves the next bot\'s ad', async() => {
  const answers: ((result: any) => void)[] = [];
  const viewSponsoredMessage = vi.fn(async() => true);
  const plate = createChatSponsoredPlate(
    {setFloating: vi.fn()} as any,
    {isBot: true} as any,
    {appMessagesManager: {getSponsoredMessage: () => new Promise((resolve) => answers.push(resolve)), viewSponsoredMessage}} as any
  );
  const answer = (index: number) => answers[index]({_: 'messages.sponsoredMessages', messages: [{...ad}]});

  plate.setPeerId((5 as UserId).toPeerId(false));
  plate.setPeerId(NULL_PEER_ID);
  answer(0);
  await pause(0);
  expect(viewSponsoredMessage).not.toHaveBeenCalled();
  expect(plate.isVisible()).toBe(false);

  plate.setPeerId((5 as UserId).toPeerId(false));
  answer(1);
  await pause(0);
  mocks.buttons.mock.lastCall![0].handleReportAd();
  plate.setPeerId((6 as UserId).toPeerId(false));
  answer(2);
  await pause(0);
  mocks.showAdReport.mock.lastCall![1]();
  expect(plate.isVisible()).toBe(true);

  viewSponsoredMessage.mockClear();
  plate.setPeerId((7 as UserId).toPeerId(false));
  plate.destroy();
  answer(3);
  await pause(0);
  expect(viewSponsoredMessage).not.toHaveBeenCalled();
});
