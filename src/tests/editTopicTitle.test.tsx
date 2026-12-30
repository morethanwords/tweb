// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputEditorUi';
import '@helpers/peerIdPolyfill';
import type {JSX} from 'solid-js';
import {render} from 'solid-js/web';
import {afterEach, expect, test, vi} from 'vitest';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';

const mocks = vi.hoisted(() => ({
  collected: undefined as Promise<void> | undefined,
  tab: undefined as any
}));

vi.mock('@lib/customEmoji/element', () => ({default: {create: vi.fn()}}));
vi.mock('@lib/customEmoji/renderer', () => ({CustomEmojiRendererElement: {create: vi.fn()}}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({useHotReloadGuard: () => ({appImManager: {}, appSidebarLeft: {}})}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({
    collect: (promise: Promise<void>) => {
      mocks.collected = promise;
    }
  })
}));
vi.mock('@components/toastError', () => ({default: vi.fn()}));
vi.mock('@components/checkboxFieldTsx', () => ({default: (): any => null}));
vi.mock('@components/rowTsx', () => ({default: {}}));
vi.mock('@components/section', () => ({
  default: (props: {children?: JSX.Element, contentProps?: {ref: (element: HTMLElement) => void}}) => (
    <div><div ref={(element) => props.contentProps?.ref(element)}>{props.children}</div></div>
  )
}));
vi.mock('@components/buttonIcon', () => ({
  default: (className: string) => {
    const button = document.createElement('button');
    button.className = className;
    return button;
  }
}));
vi.mock('@components/wrappers/messageActionTextNewUnsafe', () => ({wrapTopicIcon: async() => document.createElement('span')}));
vi.mock('@components/emoticonsDropdown/tabs/emoji', () => ({
  default: class {
    public container = document.createElement('div');
    public init = async() => {};
    public getCustomCategory = vi.fn();
    public addEmojiToCategory = vi.fn();
    public setActive = vi.fn();
    public destroy = vi.fn();
  }
}));

import EditTopic from '@components/sidebarRight/tabs/editTopic';
import {TOPIC_COLORS} from '@appManagers/constants';

let dispose: VoidFunction | undefined;
const {animate} = Element.prototype;

afterEach(() => {
  Element.prototype.animate = animate;
  dispose?.();
  mocks.tab.listenerSetter.removeAll();
  mocks.tab.middlewareHelper.destroy();
  document.body.replaceChildren();
});

test.each([
  [128, true],
  [129, false]
])('a topic\'s title of %d characters can be saved: %s', async(length, canSave) => {
  // jsdom has no animations
  Element.prototype.animate = (() => ({addEventListener: vi.fn()})) as any;
  const topic = {_: 'forumTopic', pFlags: {}, id: 5, title: 'a'.repeat(100), icon_color: TOPIC_COLORS[0]};
  const element = () => document.body.appendChild(document.createElement('div'));
  const tab = mocks.tab = {
    container: element(),
    header: element(),
    scrollable: element(),
    listenerSetter: new ListenerSetter(),
    middlewareHelper: getMiddleware(),
    close: vi.fn(),
    shown: Promise.resolve(),
    slider: {getHistory: () => [mocks.tab]},
    managers: {dialogsStorage: {getForumTopic: async() => topic}},
    payload: {peerId: (100 as ChatId).toPeerId(true), threadId: topic.id}
  };
  dispose = render(() => <EditTopic />, element());
  await mocks.collected;

  const input = tab.scrollable.querySelector<HTMLElement>('.input-field-input')!;
  input.textContent = 'a'.repeat(length);
  input.dispatchEvent(new Event('input', {bubbles: true}));

  expect(!tab.header.querySelector('.btn-confirm')!.classList.contains('hide')).toBe(canSave);
});
