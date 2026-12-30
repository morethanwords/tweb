// @vitest-environment ./src/tests/domEnv.ts
import type EmojiTab from '@components/emoticonsDropdown/tabs/emoji';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {ManualIntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/emoticonsDropdown/tabs/emoji', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/emoticonsDropdown/tabs/gifs', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/emoticonsDropdown/tabs/stickers', () => import('@/tests/mocks/stubModule'));

stubBrowserGlobals();

test.each(['header', 'section'])('scrolling from Recent to smileys and back (first notification from the %s)', async(first) => {
  const {EmoticonsDropdown} = await import('@components/emoticonsDropdown');
  const {default: Scrollable, ScrollableX} = await import('@components/scrollable');
  const content = document.createElement('div');
  const scrollable = new Scrollable(content);
  const menu = document.createElement('div');
  const inner = document.createElement('div');
  const menuScroll = new ScrollableX(inner);
  const elements = () => ({container: document.createElement('div'), menuTab: document.createElement('div')});
  const recent = {elements: elements()};
  const smiles = {elements: elements(), menuScroll};
  menu.append(recent.elements.menuTab, inner);
  menuScroll.append(smiles.elements.menuTab);
  const categories = document.createElement('div');
  categories.append(recent.elements.container, smiles.elements.container);
  scrollable.append(categories);

  const tab = {
    content,
    getCategoryByContainer: (target: HTMLElement) => [recent, smiles].find((item) => item.elements.container === target)
  } as unknown as EmojiTab;
  ManualIntersectionObserverMock.reset();
  vi.stubGlobal('IntersectionObserver', ManualIntersectionObserverMock);
  const {stickyIntersector} = EmoticonsDropdown.menuOnClick(tab, menu, scrollable);
  stickyIntersector.observeStickyHeaderChanges(recent.elements.container);
  stickyIntersector.observeStickyHeaderChanges(smiles.elements.container);
  const [headers, sections] = ManualIntersectionObserverMock.instances;
  const rootBounds = new DOMRect(0, 0, 380, 371);
  const reportRecent = (visible: boolean) => sections.trigger(recent.elements.container, visible, {
    rootBounds, boundingClientRect: new DOMRect(0, 42 - scrollable.scrollPosition, 380, 205)
  });

  scrollable.scrollPosition = 200;
  reportRecent(true);
  expect(recent.elements.menuTab.classList.contains('active')).toBe(true);

  scrollable.scrollPosition = 300;
  if(first === 'section') reportRecent(false);
  headers.trigger(smiles.elements.container.lastElementChild!, false, {rootBounds, boundingClientRect: new DOMRect(0, -53, 380, 1)});
  if(first === 'header') reportRecent(false);
  expect(smiles.elements.menuTab.classList.contains('active')).toBe(true);
  expect(inner.classList.contains('active')).toBe(true);

  scrollable.scrollPosition = 0;
  reportRecent(true);
  expect(recent.elements.menuTab.classList.contains('active')).toBe(true);
  expect(inner.classList.contains('active')).toBe(false);

  stickyIntersector.disconnect();
  scrollable.destroy();
  menuScroll.destroy();
});

test.each([
  {search: 42, recent: 446, expected: 489},
  {search: 0, recent: 446, expected: 447},
  {search: 42, recent: 0, expected: 0}
])('reopening a promoted sticker pack with $search px of search and $recent px of Recent above it', async({search, recent, expected}) => {
  const {EmoticonsDropdown} = await import('@components/emoticonsDropdown');
  const {default: Scrollable, ScrollableX} = await import('@components/scrollable');
  const {default: StickersTabCategory, EmoticonsTabStyles} = await import('@components/emoticonsDropdown/category');
  const content = document.createElement('div');
  const scrollable = new Scrollable(content);
  const menuScroll = new ScrollableX();
  const tab = {content, scrollable, menuScroll} as unknown as EmojiTab;
  const pack = new StickersTabCategory({
    id: '11',
    overflowElement: content,
    styles: EmoticonsTabStyles.Stickers!,
    getContainerSize: () => ({width: 380, height: 371})
  });
  const {container, menuTab} = pack.elements;
  const categories = document.createElement('div');
  scrollable.append(categories);
  if(recent) {
    categories.append(document.createElement('div'));
    menuScroll.append(document.createElement('div'));
  }
  categories.append(container);
  menuScroll.append(menuTab);
  Object.defineProperties(categories, {offsetParent: {value: scrollable.container}, offsetTop: {value: search}});
  Object.defineProperties(container, {offsetParent: {value: search ? categories : scrollable.container}, offsetTop: {value: recent}});

  const {setActiveStatic, stickyIntersector} = EmoticonsDropdown.menuOnClick(tab, menuScroll.container, scrollable);
  setActiveStatic(pack);
  expect(scrollable.scrollPosition).toBe(expected);
  expect(menuTab.classList.contains('active')).toBe(true);

  stickyIntersector.disconnect();
  pack.middlewareHelper.destroy();
  scrollable.destroy();
  menuScroll.destroy();
});
