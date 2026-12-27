// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import pause from '@helpers/schedulers/pause';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/wrappers/messageForReply', () => ({default: async() => document.createDocumentFragment()}));
vi.mock('@components/peerTitle', () => ({default: class {
  public element = document.createElement('span');
}}));

const FROM = 5 as PeerId;

function setup(left: number[]) {
  const checkbox = () => {
    const form = document.createElement('form');
    const label = document.createElement('label');
    form.append(label);
    return {checkboxField: {label, checked: true, setValueSilently() {}}};
  };
  const setTopInfo = vi.fn();
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {},
    forwardElements: {
      showSender: checkbox(), hideSender: checkbox(), showCaption: checkbox(), hideCaption: checkbox(), modifyArgs: []
    },
    managers: {appMessagesManager: {
      getMessageByPeer: async(_peerId: PeerId, mid: number) => left.includes(mid) ?
        {_: 'message', mid, fromId: FROM, pFlags: {}, message: 'text'} :
        undefined
    }},
    setTopInfo,
    setCurrentHover() {}
  });
  return {host, setTopInfo};
}

test('the messages left are still forwarded when one of them was deleted', async() => {
  const {host, setTopInfo} = setup([1, 3]);

  host.initMessagesForward({[FROM]: [1, 2, 3]});
  await pause(10);

  expect(setTopInfo).toHaveBeenCalledTimes(1);
  expect(host.forwarding).toEqual({[FROM]: [1, 3]});
});

test('nothing is offered to forward when all of them were deleted', async() => {
  const {host, setTopInfo} = setup([]);

  host.initMessagesForward({[FROM]: [1]});
  await pause(10);

  expect(setTopInfo).not.toHaveBeenCalled();
  expect(host.forwarding).toBeUndefined();
});

test('a forward sent while the bar is being refreshed does not come back', async() => {
  const {host, setTopInfo} = setup([1]);
  host.forwarding = {[FROM]: [1, 2]};

  host.initMessagesForward({[FROM]: [1, 2]});
  host.forwarding = undefined;
  await pause(10);

  expect(setTopInfo).not.toHaveBeenCalled();
  expect(host.forwarding).toBeUndefined();
});
