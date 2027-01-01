// @vitest-environment ./src/tests/domEnv.ts
import {createRoot} from 'solid-js';
import {compile} from 'sass';
import '@/tests/helpers/a11yLayer';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import simulateEvent from '@helpers/dom/dispatchEvent';
import rootScope from '@lib/rootScope';

vi.mock('@environment/touchSupport', () => ({default: true}));
vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener() {}, getState: async() => ({})}}));
vi.mock('@components/emoticonsDropdown/tabs/emoji', () => ({default: class {}}));
vi.mock('@helpers/solid/animations', () => ({default: (props: {children: HTMLElement}) => () => props.children}));
vi.mock('@components/wrappers/video', () => ({default: async() => ({})}));
vi.mock('@components/mediaPeek', () => ({default: () => {}}));
vi.mock('@helpers/dom/createStickersContextMenu', () => ({default: () => {}}));

const searchGifs = vi.fn(async(query: string) => ({documents: query === '🐈' ? [{id: '1'}] : [], nextOffset: ''}));
let GifsTab: typeof import('@components/emoticonsDropdown/tabs/gifs').default;
let tab: InstanceType<typeof GifsTab>;
let dispose: () => void;
let input: HTMLInputElement;

beforeAll(async() => {
  stubComponentGlobals();
  const {installLocalStrings} = await import('@/tests/helpers/localLangPack');
  installLocalStrings();
  ({default: GifsTab} = await import('@components/emoticonsDropdown/tabs/gifs'));
  const managers = rootScope.managers;
  rootScope.managers = {
    appEmojiManager: {getEmojiGroups: async() => [{group: {_: 'emojiGroup', title: 'Cats', emoticons: ['🐈']}}]},
    appGifsManager: {searchGifs}
  } as any;
  const style = document.createElement('style');
  style.textContent = compile('src/scss/partials/_emojiDropdown.scss').css;
  document.head.append(style);
  return () => {
    style.remove();
    rootScope.managers = managers;
  };
}, 120_000);

beforeEach(() => {
  searchGifs.mockClear();
  tab = createRoot((cleanup) => {
    dispose = cleanup;
    return new GifsTab({managers: rootScope.managers});
  });
  tab.emoticonsDropdown = {onMediaClick() {}, addLazyLoadQueueRepeat() {}} as any;
  document.body.append(tab.container);
  input = tab.container.querySelector('input')!;
});

afterEach(() => {
  tab.destroy();
  dispose();
  tab.container.remove();
  vi.useRealTimers();
});

test('tapping the picker search hint focuses the input on touch with no editor active', () => {
  expect(document.activeElement).toBe(document.body);
  tab.container.querySelector<HTMLElement>('.input-search-placeholder')!.click();
  expect(input.matches(':focus')).toBe(true);
});

test('the GIF picker hides the hint and categories immediately but waits to search', () => {
  vi.useFakeTimers();
  const strip = tab.container.querySelector<HTMLElement>('.emoticons-search-input-scrollable')!;
  const hint = strip.querySelector('.input-search-placeholder')!;
  expect(strip.classList.contains('is-searching')).toBe(false);
  expect(getComputedStyle(hint).pointerEvents).not.toBe('none');
  for(const letter of 'cat') {
    input.value += letter;
    simulateEvent(input, 'input');
    expect(strip.classList.contains('is-searching')).toBe(true);
    expect(getComputedStyle(hint).pointerEvents).toBe('none');
    expect(strip.inert).toBe(true);
    vi.advanceTimersByTime(150);
  }
  expect(searchGifs).not.toHaveBeenCalled();
  vi.advanceTimersByTime(250);
  expect(searchGifs).toHaveBeenCalledExactlyOnceWith('cat');
  expect(strip.classList.contains('is-searching')).toBe(true);

  simulateClickEvent(tab.container.querySelector('.input-search-clear')!);
  expect(strip.inert).toBe(false);
  expect(strip.classList.contains('is-searching')).toBe(false);
  expect(getComputedStyle(hint).pointerEvents).not.toBe('none');
});

test('clearing GIF search releases the result grid and its scroll listener', async() => {
  const {container} = tab.scrollable;
  using added = vi.spyOn(container, 'addEventListener');
  using removed = vi.spyOn(container, 'removeEventListener');
  tab.container.querySelector<HTMLElement>('.emoticons-search-input-category')!.click();
  const result = await vi.waitUntil(() => container.querySelector<HTMLElement>('.gif'));
  const listener = added.mock.calls.find(([type]) => type === 'scroll')![1];
  const alive = result.middlewareHelper!.get();

  simulateClickEvent(tab.container.querySelector('.input-search-clear')!);
  await vi.waitUntil(() => !result.isConnected);
  await vi.waitFor(() => expect(removed).toHaveBeenCalledWith('scroll', listener));
  expect(alive()).toBe(false);
});

test('typing after a GIF category keeps its results during the debounce and clearing returns to saved GIFs', async() => {
  const category = tab.container.querySelector<HTMLElement>('.emoticons-search-input-category')!;
  const back = tab.container.querySelector<HTMLElement>('.emoticons-search-input-arrow')!;
  category.click();
  const result = await vi.waitUntil(() => tab.container.querySelector('.gif'));
  expect(back.inert).toBe(false);

  vi.useFakeTimers();
  input.value = 'cat';
  simulateEvent(input, 'input');
  expect(back.classList.contains('is-hiding')).toBe(true);
  expect(back.inert).toBe(true);
  await vi.advanceTimersByTimeAsync(300);
  expect(searchGifs).toHaveBeenCalledExactlyOnceWith('🐈');
  expect(result.isConnected).toBe(true);

  simulateClickEvent(tab.container.querySelector('.input-search-clear')!);
  await vi.advanceTimersByTimeAsync(500);
  expect(searchGifs).toHaveBeenCalledTimes(1);
  expect(result.isConnected).toBe(false);
  expect(category.getAttribute('aria-pressed')).toBe('false');
});
