import '@/tests/mocks/workersAndSidebars';
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import I18n from '@lib/langPack';

// * the tab's base is not what is tested, and it pulls the whole sidebar in
vi.mock('@components/forumTab/forumTab', () => import('@/tests/mocks/forumTab'));

// The header of a channel's direct messages says how many chats (threads) there are, and it follows every change of
// that count - a thread that comes, one that goes - not only the first.

const parentPeerId = (1000 as ChatId).toPeerId(true);

describe('monoforum tab: the count of chats in the header', () => {
  test('follows every change of the count', async() => {
    stubBrowserGlobals();
    // * the plural forms need the language's rules, which nothing here sets
    I18n.strings.set('ChannelDirectMessages.ThreadsCount', {_: 'langPackString', key: 'ChannelDirectMessages.ThreadsCount', value: '%d Chats'});
    const {MonoforumTab} = await import('@components/forumTab/monoforumTab');

    const counts = [5, 4, 3];
    const tab = Object.create(MonoforumTab.prototype);
    tab.peerId = parentPeerId;
    tab.managers = {monoforumDialogsStorage: {getDialogs: () => Promise.resolve({count: counts.shift()})}};

    const subtitle = document.createElement('div');
    subtitle.append(tab.dialogsCountI18nEl = document.createElement('span'));

    for(const expected of ['5', '4', '3']) {
      await tab.updateDialogsCount();
      expect(subtitle.childElementCount).toBe(1);
      expect(subtitle.textContent).toContain(expected);
    }
  }, 60e3);
});
