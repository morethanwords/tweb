// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {ChatType} from '@components/chat/chatType';

const mocks = vi.hoisted(() => ({
  rejected: Symbol('rejected'),
  managers: {} as any,
  i18n: vi.fn((_key: string, _args?: any[]) => document.createElement('span')),
  close: vi.fn(),
  showTooltip: vi.fn(),
  showStarsPopup: vi.fn(),
  toastNew: vi.fn(),
  showEmojiStakePopup: vi.fn(),
  prepareWithoutChat: vi.fn(async(): Promise<any> => undefined)
}));

vi.mock('@components/chat/paidMessagesInterceptor', () => ({
  PAYMENT_REJECTED: mocks.rejected,
  default: {prepareStarsForPayment: mocks.prepareWithoutChat}
}));
vi.mock('@components/tooltip', () => ({default: mocks.showTooltip}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/icon', () => ({default: () => document.createElement('i')}));
vi.mock('@components/popups/emojiStake', () => ({default: mocks.showEmojiStakePopup}));
vi.mock('@lib/langPack', () => ({i18n: mocks.i18n}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: () => mocks.managers}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {showStarsPopup: mocks.showStarsPopup}}));

import captureChatSending from '@components/chat/captureChatSending';
import offerDiceStake from '@components/chat/diceStake';

const STAKE = '1234567891';

function setup({stake = STAKE, balance = '5000000000', ephemeral = false, suggestedPost, type = ChatType.Chat}: {
  stake?: string,
  balance?: string,
  ephemeral?: boolean,
  suggestedPost?: object,
  type?: ChatType
} = {}) {
  const getEmojiGameInfo = vi.fn().mockResolvedValue({
    _: 'messages.emojiGameDiceInfo',
    game_hash: 'hash',
    prev_stake: stake,
    current_streak: 0,
    params: [0, 300, 600, 1300, 1600, 2000, 20000]
  });
  const sendStakeDice = vi.fn().mockResolvedValue(undefined);
  const prepareStarsForPayment = vi.fn().mockResolvedValue(undefined);
  const updateLocalStarsBalance = vi.fn();
  const getStarsStatusTon = vi.fn(async(_overwrite?: boolean) => ({balance: {_: 'starsTonAmount', amount: balance}}));
  const refreshFullPeer = vi.fn();
  mocks.managers = {
    appMessagesManager: {getEmojiGameInfo, sendStakeDice},
    appPaymentsManager: {getStarsStatusTon, updateLocalStarsBalance},
    appProfileManager: {refreshFullPeer}
  };
  const chat: any = {
    type,
    peerId: 42,
    getMessageSendingParams: () => ({peerId: chat.peerId})
  };
  chat.input = {
    chat,
    takeSendingParams: async() => chat.getMessageSendingParams(),
    onMessageSent: vi.fn(),
    dropReply: vi.fn(),
    showSlowModeTooltipIfNeeded: vi.fn(async() => false),
    isEphemeralComposerMode: () => ephemeral,
    suggestedPost,
    paidMessageInterceptor: {prepareStarsForPayment, takeBackPayment: vi.fn()}
  };

  const element = document.createElement('div');
  document.body.append(element);
  const offer = async(byKeyboard?: boolean) => {
    const offered = await offerDiceStake({sending: captureChatSending(chat), element, container: document.body, byKeyboard});
    await vi.advanceTimersByTimeAsync(0);
    return offered;
  };
  const press = async(link: 'change' | 'send') => {
    const [, args] = mocks.i18n.mock.calls[0];
    (args![link === 'change' ? 1 : 2] as HTMLElement).click();
    await vi.advanceTimersByTimeAsync(0);
  };
  return {chat, getEmojiGameInfo, sendStakeDice, prepareStarsForPayment, getStarsStatusTon, updateLocalStarsBalance, refreshFullPeer, offer, press};
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.showTooltip.mockReturnValue({close: mocks.close});
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('the stake offered on a dice', () => {
  it('is not sent while slow mode makes the user wait', async() => {
    const {chat, offer, press, sendStakeDice} = setup();
    chat.input.showSlowModeTooltipIfNeeded.mockResolvedValue(true);
    await offer();
    await press('send');
    expect(chat.input.showSlowModeTooltipIfNeeded).toHaveBeenCalledTimes(1);
    expect(sendStakeDice).not.toHaveBeenCalled();
  });

  it('names the amount to its last digit and sends exactly it', async() => {
    const {offer, press, sendStakeDice} = setup();
    expect(await offer()).toBe(true);
    expect((mocks.i18n.mock.calls[0][1]![0] as HTMLElement).textContent!.trim()).toBe('1.234567891');
    expect(sendStakeDice).not.toHaveBeenCalled();

    await press('send');
    expect(sendStakeDice).toHaveBeenCalledTimes(1);
    expect(sendStakeDice.mock.calls[0][0]).toMatchObject({peerId: 42, stake: STAKE, gameHash: 'hash'});
  });

  it('is sent once, however many times its link is pressed', async() => {
    const {offer, press, sendStakeDice} = setup();
    await offer();
    await press('send');
    await press('send');

    expect(sendStakeDice).toHaveBeenCalledTimes(1);
  });

  it('throws without a look at the balance when nothing is staked', async() => {
    const {offer, press, sendStakeDice} = setup({stake: '0', balance: '0'});
    await offer();
    await press('send');

    expect(sendStakeDice.mock.calls[0][0].stake).toBe('0');
    expect(mocks.showStarsPopup).not.toHaveBeenCalled();
  });

  it('goes by the balance known already, which is asked for again once it is sent', async() => {
    const {offer, press, sendStakeDice, getStarsStatusTon} = setup();
    await offer();
    await press('send');

    expect(getStarsStatusTon.mock.calls).toEqual([[], [true]]);
    expect(getStarsStatusTon.mock.invocationCallOrder[1]).toBeGreaterThan(sendStakeDice.mock.invocationCallOrder[0]);
  });

  it('has the balance asked for again as its popup opens', async() => {
    const {offer, press, getStarsStatusTon, updateLocalStarsBalance} = setup();
    await offer();
    expect(getStarsStatusTon).not.toHaveBeenCalled();
    await press('change');

    expect(getStarsStatusTon.mock.calls).toEqual([[true]]);
    expect(updateLocalStarsBalance).toHaveBeenCalledTimes(1);
  });

  it('sends the amount chosen in the popup', async() => {
    const {offer, press, sendStakeDice} = setup();
    await offer();
    await press('change');
    await vi.waitFor(() => expect(mocks.showEmojiStakePopup).toHaveBeenCalled());
    expect(sendStakeDice).not.toHaveBeenCalled();

    expect(await mocks.showEmojiStakePopup.mock.calls[0][0].onSubmit('2000000000')).toBe(true);
    expect(sendStakeDice.mock.calls[0][0].stake).toBe('2000000000');
  });

  it('is offered in the popup when asked for from the keyboard', async() => {
    const {offer} = setup();
    expect(await offer(true)).toBe(true);
    await vi.waitFor(() => expect(mocks.showEmojiStakePopup).toHaveBeenCalledTimes(1));
    expect(mocks.showTooltip).not.toHaveBeenCalled();
  });

  it.each([
    ['takes the reply it answered with', 'reply', 1],
    ['leaves an edit under way', 'edit', 0],
    ['leaves a forward under way', 'forward', 0]
  ])('%s', async(_, helperType, dropped) => {
    const {chat, offer, press} = setup();
    chat.input.helperType = helperType;
    await offer();
    await press('send');

    // * neither the field nor, by the second argument, whatever stands above it
    expect(chat.input.onMessageSent.mock.calls).toEqual([[false]]);
    expect(chat.input.dropReply).toHaveBeenCalledTimes(dropped);
  });

  it.each([
    ['the game is unavailable', async() => ({_: 'messages.emojiGameUnavailable'})],
    ['the request fails', async() => {
      throw {type: 'INTERNAL'};
    }]
  ])('is not there when %s', async(_, answer) => {
    const {offer, getEmojiGameInfo} = setup();
    getEmojiGameInfo.mockImplementation(answer);

    expect(await offer()).toBe(false);
    expect(mocks.showTooltip).not.toHaveBeenCalled();
  });

  it.each([
    ['scheduled messages', {type: ChatType.Scheduled}],
    ['a message one member sees', {ephemeral: true}],
    ['a suggested post, whose price it would carry', {suggestedPost: {stars: 50}}]
  ])('is not there for %s', async(_, options) => {
    const {offer, getEmojiGameInfo} = setup(options);

    expect(await offer()).toBe(false);
    expect(getEmojiGameInfo).not.toHaveBeenCalled();
  });

  it('goes to the chat its dice was clicked in, whichever is open by the press', async() => {
    const {chat, offer, press, sendStakeDice} = setup();
    await offer();
    chat.peerId = 43;
    await press('send');

    expect(sendStakeDice.mock.calls).toHaveLength(1);
    expect(sendStakeDice.mock.calls[0][0]).toMatchObject({peerId: 42, stake: STAKE});
  });

  it('leaves no tooltip in another chat opened before the answer, even with no game', async() => {
    const {chat, offer, getEmojiGameInfo} = setup();
    getEmojiGameInfo.mockImplementation(async() => {
      chat.peerId = 43;
      return {_: 'messages.emojiGameUnavailable'};
    });

    expect(await offer()).toBe(true);
    expect(mocks.showTooltip).not.toHaveBeenCalled();
  });
});

describe('a stake that cannot be paid', () => {
  it('asks for a top-up and is not sent, nor sent by the top-up', async() => {
    const {offer, press, sendStakeDice, updateLocalStarsBalance} = setup({balance: '1234567890'});
    await offer();
    await press('send');

    expect(sendStakeDice).not.toHaveBeenCalled();
    expect(mocks.showStarsPopup.mock.calls).toEqual([[{itemPrice: STAKE, ton: true}]]);
    expect(updateLocalStarsBalance.mock.calls).toEqual([[{_: 'starsTonAmount', amount: '1234567890'}]]);
    expect(updateLocalStarsBalance.mock.invocationCallOrder[0]).toBeLessThan(mocks.showStarsPopup.mock.invocationCallOrder[0]);
  });

  it('neither goes nor asks for a top-up once its popup was closed while the balance was asked for', async() => {
    for(const balance of ['1', '5000000000']) {
      const {offer, press, sendStakeDice} = setup({balance});
      mocks.i18n.mockClear();
      mocks.showEmojiStakePopup.mockClear();
      await offer();
      await press('change');
      await vi.waitFor(() => expect(mocks.showEmojiStakePopup).toHaveBeenCalled());

      expect(await mocks.showEmojiStakePopup.mock.calls[0][0].onSubmit(STAKE, () => true)).toBe(false);
      expect(sendStakeDice).not.toHaveBeenCalled();
      expect(mocks.showStarsPopup).not.toHaveBeenCalled();
    }
  });

  it('is sent with a balance of exactly the stake', async() => {
    const {offer, press, sendStakeDice} = setup({balance: STAKE});
    await offer();
    await press('send');

    expect(sendStakeDice).toHaveBeenCalledTimes(1);
  });

  it('asks for a top-up when the server is the one to say so', async() => {
    const {offer, press, sendStakeDice} = setup();
    sendStakeDice.mockRejectedValue({type: 'BALANCE_TOO_LOW'});
    await offer();
    await press('send');

    expect(mocks.showStarsPopup).toHaveBeenCalledTimes(1);
  });

  it('says that its message was not paid for when that costs more Stars by now, and asks for the new price', async() => {
    const {offer, press, sendStakeDice, refreshFullPeer} = setup();
    sendStakeDice.mockRejectedValue({type: 'ALLOW_PAYMENT_REQUIRED_20', code: 403});
    await offer();
    await press('send');

    expect(mocks.toastNew.mock.calls[0][0]).toMatchObject({langPackKey: 'PaidMessages.FailedToPayForMessage'});
    expect(mocks.i18n).toHaveBeenCalledWith('Stars', [20]);
    expect(refreshFullPeer).toHaveBeenCalledWith(42);
    expect(mocks.showStarsPopup).not.toHaveBeenCalled();
  });

  it('is not sent when paying for the message itself was turned down', async() => {
    const {offer, press, prepareStarsForPayment, sendStakeDice} = setup();
    prepareStarsForPayment.mockResolvedValue(mocks.rejected);
    await offer();
    await press('send');

    expect(sendStakeDice).not.toHaveBeenCalled();
  });

  it('goes with the Stars confirmed for its message', async() => {
    const {offer, press, prepareStarsForPayment, sendStakeDice} = setup();
    const confirmedPaymentResult = {starsAmount: 10, canUndo: false};
    prepareStarsForPayment.mockResolvedValue(confirmedPaymentResult);
    await offer();
    await press('send');

    expect(sendStakeDice.mock.calls[0][0].confirmedPaymentResult).toBe(confirmedPaymentResult);
  });
});
