// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@/tests/helpers/a11yLayer';
import '@helpers/peerIdPolyfill';
import {layoutChat, makeLayoutComposer} from '@/tests/helpers/composerLayout';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';
import deferred from '@/tests/helpers/deferred';
import apiManagerProxy from '@lib/apiManagerProxy';
import liteMode from '@helpers/liteMode';
import rootScope from '@lib/rootScope';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));
vi.mock('@components/peerTitle', () => ({default: class {element = document.createElement('span')}}));
vi.mock('@components/wrappers/getChatMembersString', () => ({default: () => '10'}));
vi.mock('@components/avatarNew', () => ({
  avatarNew: ({peerId}: {peerId: PeerId}) => {
    const node = document.createElement('div');
    node.dataset.peerId = String(peerId);
    return {node, readyThumbPromise: Promise.resolve()};
  }
}));

const peerId = (-101).toPeerId();
const channel = {_: 'peerChannel', channel_id: 201};
const personal = {_: 'peerUser', user_id: 1};

async function openGroup() {
  const profile = deferred<object>();
  const getFull = async() => ({cached: false, result: profile.promise});
  const managers = Object.create(makeAnsweringManagers({
    'appPeersManager.isChannel': () => true,
    'appChatsManager.getSendAs': () => [personal, channel].map(peer => ({peer, pFlags: {}})),
    'appProfileManager.getProfileByPeerId': () => profile.promise
  }));
  managers.acknowledged = {appProfileManager: {getProfileByPeerId: getFull, getChannelFull: getFull}};
  const previous = rootScope.managers;
  rootScope.managers = managers;
  vi.spyOn(liteMode, 'isAvailable').mockReturnValue(false);
  Object.assign(apiManagerProxy, {isPremiumFeaturesHidden: async() => false});
  const el = () => document.createElement('div');
  const wrapper = el();
  document.body.append(wrapper);
  const botCommandsToggle = el();
  wrapper.append(botCommandsToggle);
  const input = makeLayoutComposer({
    chat: layoutChat({peerId, isChannel: true}),
    managers,
    newMessageWrapper: wrapper,
    botCommandsToggle,
    botCommands: {toggle: vi.fn()},
    isInputEmpty: () => true,
    getPlaceholderParams: async() => ({}),
    updateMessageInputPlaceholder: vi.fn(),
    setAiSendStylePeerId: vi.fn(),
    updateAgentComposer: vi.fn(),
    unblockBtn: el(),
    btnSuggestPost: el(),
    btnAutoDeletePeriod: el(),
    botStartBtn: el(),
    botStartBtnText: {compareAndUpdate: vi.fn()},
    inputState: {set: vi.fn()},
    setStarsAmount: vi.fn(),
    refreshStreamStoppable: vi.fn(),
    _center: vi.fn()
  });
  onTestFinished(() => {
    rootScope.managers = previous;
    input.sendAs?.destroy();
    wrapper.remove();
    vi.restoreAllMocks();
  });
  const layout = await input.finishPeerChange({peerId, middleware: () => true});
  return {input, wrapper, layout, profile};
}

test.each(['before', 'after'])('the sender arriving %s the first screen stays visible', async(when) => {
  const {input, wrapper, layout, profile} = await openGroup();
  if(when === 'after') {
    layout();
    expect(wrapper.classList.contains('has-offset')).toBe(false);
  }
  profile.resolve({_: 'channelFull', default_send_as: channel});
  await vi.waitFor(() => expect(wrapper.querySelector('.new-message-send-as-container')).toBeTruthy());
  if(when === 'before') layout();

  expect(input.sendAsPeerId).toBe(-201);
  expect(wrapper.matches('.has-offset.forwards[data-offset="as"]')).toBe(true);
});
