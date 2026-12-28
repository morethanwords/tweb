// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {afterEach, expect, it, onTestFinished, vi} from 'vitest';
import {render} from 'solid-js/web';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({
  popupFactory: undefined as unknown as () => any,
  context: undefined as any,
  scrolledBottom: undefined as (() => void) | undefined,
  search: undefined as ((value: string) => void) | undefined,
  getSavedMusic: undefined as any
}));

vi.mock('@lib/langPack', () => ({i18n: (key: string) => key}));
vi.mock('@lib/rootScope', () => ({default: {myId: 1}}));
vi.mock('@components/section', () => ({default: (props: any) => <div>{props.children}</div>}));
vi.mock('@components/putPreloader', () => ({PreloaderTsx: (): any => null}));
vi.mock('@components/lazyLoadQueue', () => ({default: class { clear() {} }}));
vi.mock('@components/emptyMediaListLoader', () => ({emptyMediaListLoaderFactory: () => {}}));
vi.mock('@components/chat/captureChatSending', () => ({default: () => ({})}));
vi.mock('@helpers/dom/clickEvent', () => ({attachClickEvent: () => {}}));
vi.mock('@appManagers/utils/docs/getAudioTitles', () => ({default: (doc: any) => ({title: doc.title})}));
vi.mock('@components/wrappers/fakeAudioMessage', () => ({
  default: async(options: any) => options.doc,
  allocateFakeAudioMid: () => 1
}));
vi.mock('@components/wrappers/document', () => ({
  default: async({message: doc}: any) => {
    const element = document.createElement('div');
    element.className = 'track';
    element.textContent = doc.title;
    return element;
  }
}));
vi.mock('@components/selectorSearch', () => ({
  default: class {
    public gradient: HTMLElement | undefined;
    public section = {container: document.createElement('div')};
    public input = {value: ''};
    constructor({onInput}: {onInput: () => void}) {
      mocks.search = (value) => {
        this.input.value = value;
        onInput();
      };
    }
    destroy() {}
  }
}));
vi.mock('@components/popups/indexTsx', () => {
  const PopupElement = (props: any) => <div>{props.children}</div>;
  PopupElement.Header = (props: any) => <div>{props.children}</div>;
  PopupElement.CloseButton = (): any => null;
  PopupElement.Title = (): any => null;
  PopupElement.Body = (props: any) => <div>{props.children}</div>;
  PopupElement.Scrollable = (props: any) => {
    mocks.scrolledBottom = props.onScrolledBottom;
    return <div>{props.children}</div>;
  };
  return {
    default: PopupElement,
    usePopupContext: () => mocks.context,
    createPopup: (factory: () => any) => {
      mocks.popupFactory = factory;
    }
  };
});

import showMusicSearchPopup from '@components/popups/musicSearch';

const TOTAL = 120;
let dispose: () => void;

async function open() {
  const all = Array.from({length: TOTAL}, (_, i) => ({_: 'document', id: i, title: `song-${i + 1}.`}));
  mocks.getSavedMusic = vi.fn(async(_userId: UserId, offset: number, limit: number) => ({
    count: all.length,
    documents: all.slice(offset, offset + limit)
  }));
  mocks.context = {
    middlewareHelper: getMiddleware(),
    managers: {
      appSavedMusicManager: {getSavedMusic: mocks.getSavedMusic},
      apiManager: {getAppConfig: async() => ({})}
    }
  };
  showMusicSearchPopup({chat: {} as any});
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => mocks.popupFactory(), container);
}

const titles = () => Array.from(document.querySelectorAll('.track'), (element) => element.textContent);

afterEach(() => {
  dispose?.();
  mocks.context?.middlewareHelper.destroy();
  document.body.replaceChildren();
});

it('goes on past the first page of the profile music as it is scrolled, keeping the rows shown', async() => {
  await open();
  await vi.waitFor(() => expect(titles()).toHaveLength(50));
  expect(mocks.getSavedMusic).toHaveBeenCalledOnce();
  const first = document.querySelector('.track');

  mocks.scrolledBottom?.();
  await vi.waitFor(() => expect(titles()).toHaveLength(100));
  mocks.scrolledBottom?.();
  await vi.waitFor(() => expect(titles()).toHaveLength(TOTAL));
  expect(document.querySelector('.track')).toBe(first);

  mocks.scrolledBottom?.();
  expect(mocks.getSavedMusic).toHaveBeenCalledTimes(3);
});

it('stops asking when the server refuses, though the list stays at its end', async() => {
  await open();
  await vi.waitFor(() => expect(titles()).toHaveLength(50));
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(() => consoleError.mockRestore());
  mocks.getSavedMusic.mockRejectedValueOnce({type: 'FLOOD_WAIT_5'});
  mocks.scrolledBottom?.();
  await vi.waitFor(() => expect(mocks.getSavedMusic).toHaveBeenCalledTimes(2));
  await pause(20);

  mocks.scrolledBottom?.();
  await pause(20);
  expect(mocks.getSavedMusic).toHaveBeenCalledTimes(2);
  expect(titles()).toHaveLength(50);
});

it('does not load the whole of the profile music for a search that finds little of it', async() => {
  await open();
  await vi.waitFor(() => expect(titles()).toHaveLength(50));
  mocks.search!('song-7.');
  expect(titles()).toEqual(['song-7.']);
  mocks.scrolledBottom?.();
  expect(mocks.getSavedMusic).toHaveBeenCalledOnce();

  mocks.search!('');
  mocks.scrolledBottom?.();
  await vi.waitFor(() => expect(titles()).toHaveLength(100));
});
