import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';
import {ChatType} from '@components/chat/chatType';
import apiManagerProxy from '@lib/apiManagerProxy';
import type {ChatSendAsOptions} from '@components/chat/sendAs';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));

/**
 * The composer makes a Send As control for every chat it is laid out for, and the outgoing chat's control stays on
 * screen until the next chat is put up, still hearing of its own chat. Who a chat's messages go out as is set by that
 * chat's control alone, and a chat put up has its control alone in the composer - also after a chat that was left
 * before it was put up.
 */

const MY_ID = (1).toPeerId();
const MY_CHANNEL_ID = (-500).toPeerId();
const GROUP_A = (-1001).toPeerId();
const GROUP_B = (-1002).toPeerId();
const GROUP_C = (-1003).toPeerId();

const {controls, defaultSendAs} = vi.hoisted(() => ({
  controls: [] as {
    peerId: PeerId,
    container: HTMLElement,
    destroyed: boolean,
    peerFullUpdate: (sendAsPeerId: PeerId) => void
  }[],
  // * who each group's messages go out as by default (`channelFull.default_send_as`)
  defaultSendAs: new Map<PeerId, PeerId>()
}));

// * what the control tells the composer, without its drawing and its requests
vi.mock('@components/chat/sendAs', () => ({default: class {
  public peerId: PeerId;
  public destroyed = false;
  public container = document.createElement('div');

  constructor(private options: ChatSendAsOptions) {
    controls.push(this);
  }

  public setPeerId(peerId: PeerId) {
    this.peerId = peerId;
  }

  public async updateManual() {
    this.options.onChange(defaultSendAs.get(this.peerId));
    return () => this.options.onReady(this.container, true);
  }

  // * its chat's full info came again: a destroyed one no longer hears of it
  public peerFullUpdate(sendAsPeerId: PeerId) {
    if(this.destroyed) return;
    this.options.onChange(sendAsPeerId);
    this.options.onReady(this.container);
  }

  public destroy() {
    this.destroyed = true;
    this.container.remove();
  }
}}));

function createInput() {
  controls.length = 0;
  const managers = makeAnsweringManagers();
  const chat = {
    peerId: undefined as PeerId,
    type: ChatType.Chat,
    isChannel: true,
    isMonoforum: false,
    canSend: async() => true,
    isPremiumRequiredToContact: async() => false,
    getAutoDeletePeriod: async() => ({cached: true, result: 0}),
    canManageAutoDelete: async() => false
  };
  const newMessageWrapper = document.createElement('div');
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat,
    managers,
    chatInput: document.createElement('div'),
    newMessageWrapper,
    getNeededFakeContainer: async(): Promise<HTMLElement> => undefined,
    filterAttachMenuButtons: () => {},
    updateOffset: () => {},
    getPlaceholderParams: async() => ({}),
    updateMessageInputPlaceholder: () => {}
  }) as ChatInput;

  // * the chat goes to a group: its layout is made, and put up when `putUp` is called
  const open = async(peerId: PeerId) => {
    chat.peerId = peerId;
    const layout = await input.finishPeerChange({peerId, middleware: () => chat.peerId === peerId});
    return {
      putUp: () => {
        try {
          layout();
        } catch{
          // * the harness has nothing more of the composer: a layout stops on it past the Send As control
        }
      }
    };
  };

  const controlsShown = () => [...newMessageWrapper.children];
  const controlOf = (peerId: PeerId) => controls.find((control) => control.peerId === peerId);

  return {input, open, controlsShown, controlOf};
}

beforeAll(() => {
  (apiManagerProxy as any).getAppConfig = async() => ({});
  defaultSendAs.set(GROUP_A, MY_ID);
  defaultSendAs.set(GROUP_B, MY_ID);
  defaultSendAs.set(GROUP_C, MY_CHANNEL_ID);
});

test('the outgoing chat\'s control, hearing of its chat while the next one is laid out, does not set who the next one\'s messages go out as', async() => {
  const {input, open, controlOf} = createInput();
  (await open(GROUP_A)).putUp();
  expect(input.sendAsPeerId).toBe(MY_ID);

  const groupC = await open(GROUP_C);
  controlOf(GROUP_A).peerFullUpdate(MY_ID);
  groupC.putUp();
  expect(input.sendAsPeerId).toBe(MY_CHANNEL_ID);

  // * and once the next chat is up
  controlOf(GROUP_A).peerFullUpdate(MY_ID);
  expect(input.sendAsPeerId).toBe(MY_CHANNEL_ID);
});

test('a chat left before it was put up leaves no control of an earlier chat behind', async() => {
  const {input, open, controlsShown, controlOf} = createInput();
  (await open(GROUP_A)).putUp();
  await open(GROUP_B);
  (await open(GROUP_C)).putUp();

  expect(controlsShown()).toEqual([controlOf(GROUP_C).container]);
  expect(input.sendAsPeerId).toBe(MY_CHANNEL_ID);

  controlOf(GROUP_A).peerFullUpdate(MY_ID);
  expect(controlsShown()).toEqual([controlOf(GROUP_C).container]);
  expect(input.sendAsPeerId).toBe(MY_CHANNEL_ID);
});
