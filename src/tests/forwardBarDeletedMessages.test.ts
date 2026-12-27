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
    return {checkboxField: {label, checked: false, setValueSilently(checked: boolean) {
      this.checked = checked;
    }}};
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

test('the names and captions are hidden as asked, until another forward takes its place', async() => {
  const {host, setTopInfo} = setup([1, 3]);
  const isHidden = () => (['hideSender', 'hideCaption'] as const).map((key) => host.forwardElements[key].checkboxField.checked);
  const reset = () => Object.values(host.forwardElements).forEach((element: any) => element.checkboxField && (element.checkboxField.checked = false));

  host.initMessagesForward({[FROM]: [1]}, undefined, undefined, {dropAuthor: true, dropCaptions: true});
  await pause(10);
  expect(isHidden()).toEqual([true, true]);

  host.initMessagesForward({[FROM]: [2]});
  await pause(10);
  expect(host.forwarding, 'the first one stays').toEqual({[FROM]: [1]});
  expect(isHidden()).toEqual([true, true]);

  // * no radio group here: what is chosen next is all that is checked
  reset();
  setTopInfo.mock.calls[0][0].callerFunc();
  await pause(10);
  expect(isHidden(), 'shown again by the user, it runs again with the options as they are').toEqual([true, false]);

  reset();
  host.initMessagesForward({[FROM]: [3]});
  await pause(10);
  expect(host.forwarding).toEqual({[FROM]: [3]});
  expect(isHidden()).toEqual([false, false]);
});
