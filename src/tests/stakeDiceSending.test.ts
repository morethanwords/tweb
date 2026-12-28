import {makeMessagesManager, makeUpdates, peerId} from '@/tests/helpers/messageSending';
import apiError from '@/tests/helpers/apiError';
import noop from '@helpers/noop';
import RepayRequestHandler from '@appManagers/utils/repayRequestHandler';
import type {InputMedia, Message, MessagesEmojiGameInfo} from '@layer';

const STAKE = '9007199254740993'; // * does not survive a trip through a number

const freshInfo: MessagesEmojiGameInfo = {
  _: 'messages.emojiGameDiceInfo',
  game_hash: 'fresh',
  prev_stake: '5',
  current_streak: 0,
  params: [0, 300, 600, 1300, 1600, 2000, 20000]
};

function setup() {
  const sending = makeMessagesManager();
  const manager = sending.manager as any;
  const invokeApiSingle = vi.fn().mockResolvedValue(freshInfo);
  manager.apiManager.invokeApiSingle = invokeApiSingle;
  manager.apiUpdatesManager.releaseReservedStars = vi.fn();
  const dispatchEvent = vi.fn();
  manager.repayRequestHandler = new RepayRequestHandler({
    rootScope: {dispatchEvent} as any,
    apiUpdatesManager: manager.apiUpdatesManager
  });
  manager.pendingByRandomId = {1: {}};

  const messages: Message.message[] = [];
  vi.spyOn(sending.manager, 'beforeMessageSending').mockImplementation((message) => {
    messages.push(message);
    (message.send!() as unknown as Promise<void>).catch(noop);
    return undefined;
  });
  const cancelPendingMessage = vi.spyOn(sending.manager, 'cancelPendingMessage').mockReturnValue(true);

  return {
    ...sending,
    messages,
    invokeApiSingle,
    dispatchEvent,
    cancelPendingMessage,
    onError: manager.onMessagesSendError as ReturnType<typeof vi.fn>,
    releaseReservedStars: manager.apiUpdatesManager.releaseReservedStars as ReturnType<typeof vi.fn>,
    send: (options = {}) => sending.manager.sendStakeDice({peerId, stake: STAKE, gameHash: 'hash', ...options}),
    requests: () => sending.invokeApiAfter.mock.calls.map(([, params]) => params as {random_id: string, media: InputMedia.inputMediaStakeDice})
  };
}

describe('a dice thrown with a stake', () => {
  it('stakes exactly the amount asked for, on the hash it was given, with 32 bytes of its own', async() => {
    const {send, requests} = setup();
    await send();

    const [{media}] = requests();
    expect(requests()).toHaveLength(1);
    expect(media).toMatchObject({_: 'inputMediaStakeDice', game_hash: 'hash', ton_amount: STAKE});
    expect(media.client_seed).toHaveLength(32);
    expect(media.client_seed.some((byte) => byte !== 0)).toBe(true);
  });

  it('shows no outcome before the server gives one', async() => {
    const {send, messages} = setup();
    await send();

    expect(messages[0].media).toEqual({_: 'messageMediaDice', emoticon: '🎲', value: 0});
  });

  it('is an ordinary throw with nothing at stake', async() => {
    const {send, requests} = setup();
    await send({stake: '0'});

    expect(requests()[0].media).toEqual({_: 'inputMediaDice', emoticon: '🎲'});
  });

  it('is not sent as a message only one member sees', async() => {
    const {send, manager, invokeApiAfter} = setup();
    vi.spyOn(manager as any, 'getEphemeralSendContext').mockReturnValue({receiverId: 5});
    const sendEphemeral = vi.spyOn(manager as any, 'sendEphemeralMessage').mockResolvedValue(undefined);
    await send();

    expect(sendEphemeral).not.toHaveBeenCalled();
    expect(invokeApiAfter).not.toHaveBeenCalled();
  });
});

describe('a stake on a hash that is no longer valid', () => {
  it('goes once more as the same message, with the same amount, a new hash and a new seed', async() => {
    const {send, requests, invokeApiAfter, onError} = setup();
    invokeApiAfter.mockRejectedValueOnce(apiError('GAME_HASH_INVALID')).mockResolvedValueOnce(makeUpdates());
    await send();

    const [first, second] = requests();
    expect(requests()).toHaveLength(2);
    expect(second.random_id).toBe(first.random_id);
    expect(second.media).toMatchObject({game_hash: 'fresh', ton_amount: STAKE});
    expect(second.media.client_seed).toHaveLength(32);
    expect(second.media.client_seed).not.toEqual(first.media.client_seed);
    expect(onError).not.toHaveBeenCalled();
  });

  it('goes no third time', async() => {
    const {send, invokeApiAfter, onError} = setup();
    invokeApiAfter.mockRejectedValue(apiError('GAME_HASH_INVALID'));

    await expect(send()).rejects.toMatchObject({type: 'GAME_HASH_INVALID'});
    expect(invokeApiAfter).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['is no longer offered', () => Promise.resolve({_: 'messages.emojiGameUnavailable'})],
    ['cannot be asked about', () => Promise.reject(apiError('INTERNAL', 500))]
  ])('fails when the game %s', async(_, answer) => {
    const {send, invokeApiAfter, invokeApiSingle, onError} = setup();
    invokeApiAfter.mockRejectedValue(apiError('GAME_HASH_INVALID'));
    invokeApiSingle.mockImplementation(answer);

    await expect(send()).rejects.toMatchObject({type: 'GAME_HASH_INVALID'});
    expect(invokeApiAfter).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('does not go once its message was deleted', async() => {
    const {send, manager, invokeApiAfter, invokeApiSingle} = setup();
    invokeApiAfter.mockRejectedValue(apiError('GAME_HASH_INVALID'));
    invokeApiSingle.mockImplementation(async() => {
      (manager as any).pendingByRandomId = {};
      return freshInfo;
    });

    await expect(send()).rejects.toMatchObject({type: 'GAME_HASH_INVALID'});
    expect(invokeApiAfter).toHaveBeenCalledTimes(1);
  });
});

describe('a refused stake', () => {
  it('leaves no message in the chat when the balance is too low', async() => {
    const {send, invokeApiAfter, cancelPendingMessage} = setup();
    invokeApiAfter.mockRejectedValue(apiError('BALANCE_TOO_LOW'));

    await expect(send()).rejects.toMatchObject({type: 'BALANCE_TOO_LOW'});
    expect(invokeApiAfter).toHaveBeenCalledTimes(1);
    expect(cancelPendingMessage).toHaveBeenCalledWith('1');
  });

  it('is marked as failed for any other reason, and not sent again', async() => {
    const {send, invokeApiAfter, onError, cancelPendingMessage} = setup();
    const refusal = apiError('CHAT_WRITE_FORBIDDEN', 403);
    invokeApiAfter.mockRejectedValue(refusal);

    await expect(send()).rejects.toBe(refusal);
    expect(invokeApiAfter).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][1]).toBe(refusal);
    expect(cancelPendingMessage).not.toHaveBeenCalled();
  });

  it('lets go of the Stars held for its message', async() => {
    const {send, invokeApiAfter, releaseReservedStars} = setup();
    invokeApiAfter.mockRejectedValue(apiError('CHAT_WRITE_FORBIDDEN', 403));

    await expect(send({confirmedPaymentResult: {starsAmount: 10, canUndo: false, reservationId: 'r'}})).rejects.toBeTruthy();
    expect(releaseReservedStars).toHaveBeenCalledWith('r', 10);
  });

  it('is never offered to be sent again, nor said to be paid for, when its message costs more Stars by now', async() => {
    const {send, invokeApiAfter, cancelPendingMessage, releaseReservedStars, dispatchEvent} = setup();
    invokeApiAfter.mockRejectedValue({...apiError('ALLOW_PAYMENT_REQUIRED_20', 403), invokeApiArgs: ['messages.sendMedia', {}]});

    await expect(send({confirmedPaymentResult: {starsAmount: 10, canUndo: false, reservationId: 'r'}})).rejects.toBeTruthy();
    expect(dispatchEvent).not.toHaveBeenCalledWith('insufficent_stars_for_message', expect.anything());
    expect(cancelPendingMessage).toHaveBeenCalledWith('1');
    expect(releaseReservedStars).toHaveBeenCalledWith('r', 10);
  });
});
