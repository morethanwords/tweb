// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  selector: undefined as any
}));

vi.mock('@environment/touchSupport', () => ({default: false}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/appSelectPeers', () => ({
  default: class {
    public input = document.createElement('input');
    public scrollable = {container: document.createElement('div')};
    public onSearchChange?: (query: string) => void;

    constructor({appendTo}: {appendTo: HTMLElement}) {
      mocks.selector = this;
      appendTo.append(this.input);
      const people = document.createElement('div');
      people.className = 'people';
      this.scrollable.container.append(document.createElement('div'), people);
    }
  }
}));
vi.mock('@components/putPreloader', () => ({setButtonLoader: vi.fn()}));
vi.mock('@components/buttonCorner', () => ({default: () => document.createElement('button')}));
vi.mock('@components/button', () => ({default: vi.fn()}));
vi.mock('@components/groupCall/inviteViaLinkRow', () => ({
  default: (options: {onClick: () => void}) => {
    const row = document.createElement('button');
    row.addEventListener('click', () => options.onClick());
    return row;
  }
}));
vi.mock('@components/section', async() => {
  const {insert} = await import('solid-js/web');
  return {
    default: (props: any) => {
      const section = document.createElement('section');
      insert(section, () => props.children);
      return section;
    }
  };
});
vi.mock('@lib/langPack', () => ({i18n: (key: string) => document.createTextNode(key)}));

import AddMembersTab from '@components/sidebarLeft/tabs/addMembers';

let dispose: VoidFunction;

function mount(onInviteViaLink?: () => Promise<void>, type = 'channel') {
  mocks.tab = {
    shown: Promise.resolve(),
    slider: {getHistory: () => [mocks.tab]},
    payload: {type, placeholder: 'SendMessageTo', skippable: false, onInviteViaLink},
    container: document.createElement('div'),
    content: document.createElement('div'),
    scrollable: {container: document.createElement('div')},
    middlewareHelper: getMiddleware(),
    managers: {}
  };
  dispose = render(() => <AddMembersTab />, document.createElement('div'));
  document.body.append(mocks.tab.content);
  const list: HTMLElement = mocks.selector.scrollable.container;
  return {list, section: list.querySelector('section')};
}

afterEach(() => {
  dispose();
  mocks.tab.content.remove();
  mocks.tab.middlewareHelper.destroy();
});

test.each(['chat', 'channel', 'privacy'])('choosing people (%s) opens with the keyboard in their search', async(type) => {
  mount(undefined, type);
  await mocks.tab.shown;
  expect(document.activeElement).toBe(mocks.selector.input);
});

test('the link stands right above the people, and is pressed once while it is asked for', async() => {
  let resolve!: VoidFunction;
  const onInviteViaLink = vi.fn(() => new Promise<void>((_resolve) => resolve = _resolve));
  const {section} = mount(onInviteViaLink);
  expect(section!.nextElementSibling!.className).toBe('people');

  const button = section!.querySelector('button')!;
  button.click();
  button.click();
  expect(onInviteViaLink).toHaveBeenCalledOnce();
  resolve();
});

test('the link gives way to search results, and is back after them', () => {
  const {section} = mount(async() => {});
  mocks.selector.onSearchChange('ann');
  expect(section!.classList.contains('hide')).toBe(true);
  mocks.selector.onSearchChange('');
  expect(section!.classList.contains('hide')).toBe(false);
});

test('no link where it is not offered', () => {
  expect(mount().section).toBeNull();
});
