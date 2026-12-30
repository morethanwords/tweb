// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import rootScope from '@lib/rootScope';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import simulateEvent from '@helpers/dom/dispatchEvent';
import pause from '@helpers/schedulers/pause';
import makeStickerSet from '@/tests/mocks/stickerSet';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

const mocks = vi.hoisted(() => ({tab: undefined as any}));

vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);

vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({appImManager: {chat: {peerId: 0}}})
}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/popups/stickers', () => ({default: vi.fn()}));
vi.mock('@components/mediaPeek', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/sticker', () => ({default: vi.fn()}));
vi.mock('@components/toastError', () => ({default: vi.fn()}));
vi.mock('@components/animationIntersector', () => ({default: {checkAnimations: vi.fn()}}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({default: (text: string) => document.createTextNode(text)}));

import Stickers from '@components/sidebarRight/tabs/stickers';

const stickerSet = (id: string, added?: boolean) => makeStickerSet(id, {count: 0, ...(added ? {installed_date: 100} : {})});

const flush = () => pause(0);

const clone = <T, >(value: T): T => structuredClone(value);

describe('the trending sets: Add / Added', () => {
  let dispose: () => void;
  let kept: {[id: string]: any};
  let toggleStickerSet: ReturnType<typeof vi.fn>;

  beforeEach(async() => {
    kept = {'1': stickerSet('1'), '2': stickerSet('2', true)};
    toggleStickerSet = vi.fn(async(set: any) => {
      const changed = kept[set.id];
      if(changed.installed_date) delete changed.installed_date;
      else changed.installed_date = 200;
      rootScope.dispatchEventSingle(changed.installed_date ? 'stickers_installed' : 'stickers_deleted', clone(changed));
      return true;
    });

    const container = document.createElement('div');
    const title = document.createElement('div');
    container.append(title);
    const scrollable = document.createElement('div');
    container.append(scrollable);
    mocks.tab = {
      middlewareHelper: getMiddleware(),
      listenerSetter: new ListenerSetter(),
      container,
      title,
      shown: Promise.resolve(),
      scrollable: {
        container: scrollable,
        append: (element: HTMLElement) => scrollable.append(element),
        checkForTriggers: vi.fn()
      },
      managers: {
        appStickersManager: {
          getFeaturedStickers: async() => Object.values(kept).map((set) => ({_: 'stickerSetNoCovered', set: clone(set)})),
          getOldFeaturedStickers: async() => ({sets: [] as any[]}),
          getStickerSet: async({id}: {id: string}) => ({set: clone(kept[id]), documents: [] as any[]}),
          readFeaturedStickerSets: vi.fn(),
          toggleStickerSet
        }
      }
    };

    document.body.append(container);
    dispose = render(() => <Stickers />, document.createElement('div'));
    await flush();
  });

  afterEach(() => {
    dispose();
    mocks.tab.listenerSetter.removeAll();
    mocks.tab.container.remove();
  });

  const button = (id: string) => mocks.tab.scrollable.container.querySelector(
    `.sticker-set[data-sticker-set="${id}"] .sticker-set-button`
  ) as HTMLButtonElement;
  const isShownAdded = (id: string) => button(id).classList.contains('gray');

  it('shows No stickers found only for a finished search without a matching set', async() => {
    const {container, managers, scrollable} = mocks.tab;
    const search = managers.appStickersManager.searchStickerSets = vi.fn(async() => []);
    const input = container.querySelector('input') as HTMLInputElement;
    const type = (value: string) => {
      input.value = value;
      simulateEvent(input, 'input');
    };
    const list = scrollable.container as HTMLElement;
    vi.useFakeTimers();
    onTestFinished(() => {vi.useRealTimers();});

    type('set 1');
    await vi.advanceTimersByTimeAsync(300);
    expect(list.querySelectorAll('.sticker-set')).toHaveLength(1);
    expect(list.textContent).not.toContain('NoStickersFound');

    type('coffee');
    await vi.advanceTimersByTimeAsync(300);
    expect(search).toHaveBeenLastCalledWith('coffee', false);
    expect(list.querySelector('.sticker-set')).toBeNull();
    expect(list.querySelector('[role="status"]')?.textContent).toBe('NoStickersFound');

    type('cats');
    expect(list.textContent).not.toContain('NoStickersFound');
    await vi.advanceTimersByTimeAsync(300);
    expect(list.textContent).toBe('NoStickersFound');
    simulateClickEvent(container.querySelector('.input-search-clear'));
    await vi.advanceTimersByTimeAsync(0);
    expect(list.textContent).not.toContain('NoStickersFound');
    expect(list.querySelectorAll('.sticker-set')).toHaveLength(2);
  });

  it('shows a set as added once the button adds it, and a second press takes it out', async() => {
    expect(isShownAdded('1')).toBe(false);

    simulateClickEvent(button('1'));
    await flush();
    expect(toggleStickerSet).toHaveBeenCalledTimes(1);
    expect(kept['1'].installed_date).toBe(200);
    expect(isShownAdded('1')).toBe(true);

    simulateClickEvent(button('1'));
    await flush();
    expect(kept['1'].installed_date).toBeUndefined();
    expect(isShownAdded('1')).toBe(false);
  });

  it('follows a set added or taken out elsewhere - its popup, another device', async() => {
    expect(isShownAdded('2')).toBe(true);

    rootScope.dispatchEventSingle('stickers_deleted', {...stickerSet('2'), pFlags: {archived: true}, installed_date: 100});
    expect(isShownAdded('2')).toBe(false);

    rootScope.dispatchEventSingle('stickers_installed', stickerSet('1', true));
    expect(isShownAdded('1')).toBe(true);
  });
});
