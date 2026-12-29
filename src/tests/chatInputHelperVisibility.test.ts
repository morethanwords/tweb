// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@/tests/helpers/a11yLayer';
import '@helpers/peerIdPolyfill';
import ListenerSetter from '@helpers/listenerSetter';
import {makeLayoutComposer} from '@/tests/helpers/composerLayout';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/appNavigationController', () => ({default: {pushItem: vi.fn(), removeByType: vi.fn()}}));
vi.mock('@components/wrappers/reply', () => ({default: () => ({container: document.createElement('div')})}));
vi.mock('@components/peerColors', () => ({setPeerColorToElement: vi.fn()}));

test('Cancel is reachable only while the composer helper is visible', () => {
  const listenerSetter = new ListenerSetter();
  const field = document.createElement('input');
  const input = makeLayoutComposer({
    chat: {container: document.createElement('div')},
    listenerSetter,
    replyElements: {},
    createButtonIcon: () => document.createElement('button'),
    createReplyLineHover: vi.fn(),
    onHelperCancelByUser: vi.fn(),
    onHelperClick: vi.fn(),
    messageInput: field,
    btnSuggestPost: document.createElement('button'),
    inputState: {set: vi.fn()},
    updateKeyboardPlaceholder: vi.fn(),
    setReplyTo: vi.fn(),
    setCurrentHover: vi.fn(),
    saveDraftDebounced: vi.fn(),
    notifyChatInputHeight: vi.fn(),
    updateSendBtn: vi.fn(),
    t: vi.fn()
  });
  input.constructReplyElements();
  const {container, cancelBtn} = input.replyElements;
  document.body.append(container, field);
  onTestFinished(() => {
    listenerSetter.removeAll();
    container.remove();
    field.remove();
  });

  expect(container.inert).toBe(true);
  input.setTopInfo({type: 'reply'});
  expect(container.inert).toBe(false);
  cancelBtn.focus();
  input.setTopInfo({type: 'forward'});
  expect(document.activeElement).toBe(cancelBtn);
  expect(container.inert).toBe(false);
  input.clearHelper();
  expect(container.inert).toBe(true);
  expect(document.activeElement).toBe(field);
});
