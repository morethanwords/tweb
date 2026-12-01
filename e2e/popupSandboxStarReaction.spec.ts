import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox} from './popupSandbox.helpers';

// * the paid reaction popup over a channel post: whom the user is shown as starts from their own reaction on the
// * post when there is one, else from the choice the account remembers (as Telegram Desktop), and the checkbox, the
// * sender menu and what Send sends all start from that one value. Opening the popup asks the server for nothing.

type Remembered = 'byName' | 'anonymous' | 'channel';
type Mine = 'anonymous' | 'byName' | 'none';

async function openPopup(page: Page, mine: Mine, remembered: Remembered) {
  await preparePopupSandbox(page, true);
  await page.evaluate(async({mine, remembered}) => {
    const [{getMockManagers}, fixtures] = await Promise.all([
      window.e2eImport('/src/components/popupSandbox/environment.ts'),
      window.e2eImport('/src/components/popupSandbox/fixtures.ts')
    ]);
    const {SELF_USER_ID, CHANNEL_PEER_ID, chatStub, makeMessage} = fixtures;
    const channelId = CHANNEL_PEER_ID.toChatId();
    const sent: PeerId[] = (window as any).sentAs = [];
    chatStub.sendReaction = (options: {sendAsPeerId: PeerId}) => {
      sent.push(options.sendAsPeerId);
      return Promise.resolve();
    };

    const self = {_: 'peerUser', user_id: SELF_USER_ID};
    const reactors = mine === 'none' ? [] : [{
      _: 'messageReactor',
      pFlags: {my: true, anonymous: mine === 'anonymous' || undefined},
      peer_id: self,
      count: 5
    }];
    getMockManagers().override({
      appMessagesManager: {
        getMessageByPeer: (peerId: PeerId, mid: number) => makeMessage({
          peerId,
          mid,
          reactions: {_: 'messageReactions', pFlags: {}, results: [], top_reactors: reactors}
        })
      },
      appReactionsManager: {
        getPaidReactionPrivacy: () => remembered === 'byName' ? {_: 'paidReactionPrivacyDefault'} :
          remembered === 'anonymous' ? {_: 'paidReactionPrivacyAnonymous'} :
            {_: 'paidReactionPrivacyPeer', peer: {_: 'inputPeerChannel', channel_id: channelId, access_hash: '0'}},
        togglePaidReactionPrivacy: (): void => undefined
      },
      // * the sender menu: the server lists the channels the user may react as, not the user
      appPeersManager: {isChannel: () => true, isMonoforum: () => false},
      appChatsManager: {
        getSendAs: () => [{_: 'sendAsPeer', pFlags: {}, peer: {_: 'peerChannel', channel_id: channelId}}]
      }
    });
  }, {mine, remembered});

  expect(await openStory(page, 'starReaction')).toBeNull();
  const popup = page.locator('.popup').filter({hasText: 'Show me in Top Senders'});
  await expect(popup).toBeVisible();
  return popup;
}

const getToggles = (page: Page) => page.evaluate(async() => {
  const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
  return getMockManagers().calls
  .filter((call: {method: string}) => call.method === 'togglePaidReactionPrivacy')
  .length;
});

async function send(page: Page, popup: ReturnType<Page['locator']>) {
  await popup.getByRole('button', {name: /^Send \d/}).click();
  await expect.poll(() => page.evaluate(() => (window as any).sentAs.length)).toBe(1);
  return page.evaluate(() => (window as any).sentAs[0] as PeerId);
}

const getAnonymous = (page: Page) => page.evaluate(async() => {
  const {SEND_PAID_REACTION_ANONYMOUS_PEER_ID} = await window.e2eImport('/src/lib/appManagers/constants.ts');
  return SEND_PAID_REACTION_ANONYMOUS_PEER_ID;
});

for(const remembered of ['byName', 'channel'] as const) {
  test(`a post the user reacted to anonymously stays anonymous, whatever the account remembers (${remembered})`, async({page}) => {
    const popup = await openPopup(page, 'anonymous', remembered);
    await expect(popup.getByRole('checkbox')).not.toBeChecked();
    // * the sender menu has come up - it reports its sender before it draws its avatar
    await expect(popup.locator('.new-message-send-as-avatar').first()).toBeAttached();
    expect(await getToggles(page)).toBe(0);

    expect(await send(page, popup)).toBe(await getAnonymous(page));
    expect(await getToggles(page)).toBe(0);
  });
}

test('a post the user has not reacted to goes as the channel the account remembers, and the user is one to choose', async({page}) => {
  const popup = await openPopup(page, 'none', 'channel');
  await expect(popup.getByRole('checkbox')).toBeChecked();
  await expect(popup.locator('.new-message-send-as-avatar').first()).toBeAttached();

  await popup.locator('.popup-stars-send-as').click();
  const menu = page.locator('.new-message-send-as-menu');
  // * the senders, under the menu's heading
  const senders = menu.locator('.btn-menu-item:not(.btn-menu-item-header)');
  await expect(senders).toHaveCount(2);
  await expect(senders.filter({hasText: 'Sandbox Channel'})).toHaveCount(1);
  // * and the user's own name
  await expect(senders.filter({hasNotText: 'Channel'})).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  const sentAs = await send(page, popup);
  const channelPeerId = await page.evaluate(async() => {
    const {CHANNEL_PEER_ID} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    return CHANNEL_PEER_ID;
  });
  expect(sentAs).toBe(channelPeerId);
});
