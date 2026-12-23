import type {Message} from '@layer';
import rootScope from '@lib/rootScope';
import ListenerSetter from '@helpers/listenerSetter';
import trackSentMessage from '@components/trackSentMessage';
import {getCurrentAccount, setCurrentAccount} from '@lib/accounts/getCurrentAccount';

const PEER_ID = 555 as PeerId;
let TEMP_MID = 9001;

const makeMessage = (mid: number, pending?: boolean) => ({
  _: 'message',
  peerId: PEER_ID,
  mid,
  id: mid,
  pFlags: pending ? {is_outgoing: true, out: true} : {out: true}
}) as unknown as Message.message;

const sent = (tempMessage: Message.message, message: Message.message) => rootScope.dispatchEventSingle('message_sent', {
  storageKey: undefined,
  tempId: tempMessage.mid,
  tempMessage,
  mid: message.mid,
  message
} as any);

const listenerSetters: ListenerSetter[] = [];
const track = (row: Message.message) => {
  const listenerSetter = new ListenerSetter();
  listenerSetters.push(listenerSetter);
  return trackSentMessage(listenerSetter, () => row);
};

const firstAccount = getCurrentAccount();
afterEach(() => {
  listenerSetters.splice(0).forEach((listenerSetter) => listenerSetter.removeAll());
  setCurrentAccount(firstAccount);
});
beforeEach(() => {
  TEMP_MID += 1;
});

describe('a send confirmed before the row was built', () => {
  test('of the same account: the row finds the sent message', () => {
    const pending = makeMessage(TEMP_MID, true);
    sent(pending, makeMessage(100));
    expect(track(pending).getMessage().mid).toBe(100);
  });

  test('of the account shown before a switch: the row of the next one keeps its own message', async() => {
    sent(makeMessage(TEMP_MID, true), makeMessage(100));
    setCurrentAccount(firstAccount === 1 ? 2 : 1);
    const pending = makeMessage(TEMP_MID, true);
    const {getMessage, whenSent} = track(pending);
    expect(getMessage()).toBe(pending);

    let resolved: Message.message;
    void whenSent().then((message) => resolved = message);
    sent(pending, makeMessage(200));
    await Promise.resolve();
    expect(resolved?.mid).toBe(200);
  });
});
