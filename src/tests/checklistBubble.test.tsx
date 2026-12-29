// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {createSignal, JSX} from 'solid-js';
import {render} from 'solid-js/web';
import type {Message, MessageMedia, TextWithEntities} from '@layer';

const mocks = vi.hoisted(() => ({updateTodo: vi.fn(), toastNew: vi.fn()}));

vi.mock('@components/chat/chat', () => ({default: {}}));
vi.mock('@components/confetti', () => ({ConfettiContainer: (): JSX.Element => null}));
vi.mock('@components/checkboxFieldTsx', () => ({default: () => <i class="checkbox" />}));
vi.mock('@components/avatarNew', () => ({AvatarNewTsx: (): JSX.Element => null}));
vi.mock('@components/peerTitleTsx', () => ({PeerTitleTsx: () => <i class="completed-by" />}));
vi.mock('@components/iconTsx', () => ({IconTsx: () => <i class="icon" />}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => 'Someone'}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: (props: {key: string}) => <span class="i18n">{props.key}</span>}));
vi.mock('@lib/rootScope', () => ({default: {premium: true, managers: {appMessagesManager: {updateTodo: mocks.updateTodo}}}}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {}}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({
  wrapEmojiTextWithEntities: ({text, entities}: TextWithEntities) => {
    const element = document.createElement(entities.length ? 'a' : 'span');
    if(entities.length) (element as HTMLAnchorElement).href = '#site';
    element.textContent = text;
    return element;
  }
}));

import {ChecklistBubble} from '@components/chat/bubbles/checklist';

// * the chat open, which may show the messages of the group it came from
const SUPERGROUP_PEER_ID = 6;

type ChecklistMessage = Message.message & {media: MessageMedia.messageMediaToDo};

function makeMessage(othersCanComplete: boolean): ChecklistMessage {
  const title = (text: string, isLink?: boolean): TextWithEntities => ({
    _: 'textWithEntities',
    text,
    entities: isLink ? [{_: 'messageEntityUrl', offset: 0, length: text.length}] : []
  });

  return {
    _: 'message',
    id: 7,
    mid: 7,
    peerId: 5,
    pFlags: {},
    media: {
      _: 'messageMediaToDo',
      todo: {
        _: 'todoList',
        pFlags: othersCanComplete ? {others_can_complete: true} : {},
        title: title('List'),
        list: [
          {_: 'todoItem', id: 1, title: title('plain')},
          {_: 'todoItem', id: 2, title: title('example.com', true)}
        ]
      },
      completions: []
    }
  } as any;
}

let dispose: () => void;

function mount(othersCanComplete: boolean) {
  const [message, setMessage] = createSignal(makeMessage(othersCanComplete));
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => (
    <ChecklistBubble out={false} message={message()} chat={{peerId: SUPERGROUP_PEER_ID} as any} richTextOptions={{}} {...{controls: {}} as any} />
  ), container);
  return {container, setMessage};
}

function click(element: Element) {
  const event = new MouseEvent('click', {bubbles: true, cancelable: true});
  element.dispatchEvent(event);
  return event;
}

afterEach(() => {
  dispose();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

test('a link in a task opens and does not tick the task', () => {
  const {container} = mount(true);

  expect(click(container.querySelector('a')!).defaultPrevented).toBe(false);
  expect(mocks.updateTodo).not.toHaveBeenCalled();
  expect(mocks.toastNew).not.toHaveBeenCalled();
});

test('a click beside the link ticks the task, in the chat of the message', () => {
  const {container} = mount(true);

  click(container.querySelector('[data-checklist-item-id="2"]')!);
  expect(mocks.updateTodo).toHaveBeenCalledWith({peerId: 5, mid: 7, taskId: 2, action: 'complete'});
});

test('the author letting others complete it, or no more, changes the checklist shown', () => {
  const {container, setMessage} = mount(false);
  const isReadonly = () => [...container.querySelectorAll('[role="checkbox"]')].map((item) => item.getAttribute('aria-readonly') === 'true');
  const checkboxes = () => container.querySelectorAll('.checkbox').length;

  expect(isReadonly()).toEqual([true, true]);
  expect(checkboxes()).toBe(0);

  setMessage(makeMessage(true));
  expect(isReadonly()).toEqual([false, false]);
  expect(checkboxes()).toBe(2);
  expect(container.textContent).toContain('GroupChecklist');
  click(container.querySelector('[data-checklist-item-id="1"]')!);
  expect(mocks.updateTodo).toHaveBeenCalledTimes(1);

  setMessage(makeMessage(false));
  expect(isReadonly()).toEqual([true, true]);
  expect(checkboxes()).toBe(0);
});
