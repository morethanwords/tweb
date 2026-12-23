import {afterEach, describe, expect, test, vi} from 'vitest';
import contextMenuController from '@helpers/contextMenuController';
import {getMiddleware} from '@helpers/middleware';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import SendMenu from '@components/chat/sendContextMenu';

vi.hoisted(() => {
  vi.stubGlobal('IntersectionObserver', class {
    public observe() {}
    public unobserve() {}
    public disconnect() {}
  });
  // * the managers' proxy (through rootScope) asks for its workers' code as it is made: none here
  vi.stubGlobal('fetch', () => new Promise(() => {}));
});

vi.mock('@components/chat/reactionsMenu', () => ({ChatReactionsMenu: class {}}));
vi.mock('@components/chat/contextMenu', () => ({default: class {}}));

const middlewares: ReturnType<typeof getMiddleware>[] = [];

afterEach(() => {
  contextMenuController.close();
  middlewares.splice(0).forEach((helper) => helper.destroy());
  document.body.replaceChildren();
});

function setup(options: {sendOptions: boolean, canDictate: boolean, canSendWhenOnline?: () => Promise<boolean>, target?: {current: number}}) {
  const button = document.createElement('button');
  document.body.append(button);
  const helper = getMiddleware();
  middlewares.push(helper);
  const onDictationClick = vi.fn();
  const menu = new SendMenu({
    onSilentClick: vi.fn(),
    onScheduleClick: vi.fn(),
    middleware: helper.get(),
    openSide: 'top-left',
    onContextElement: button,
    onOpen: () => options.sendOptions,
    canDictate: () => options.canDictate,
    canSendWhenOnline: options.canSendWhenOnline,
    onDictationClick,
    captureTarget: options.target && (() => {
      const target = options.target.current;
      return () => options.target.current === target;
    })
  });
  menu.setPeerParams({peerId: 2 as PeerId, isPaid: false});

  const open = async() => {
    button.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true}));
    await new Promise((resolve) => setTimeout(resolve, 0));
    return document.querySelector<HTMLElement>('.menu-send');
  };

  const shownRows = (element: HTMLElement) => Array.from(element.querySelectorAll<HTMLElement>('.btn-menu-item'))
  .filter((row) => !row.classList.contains('hide'))
  .map((row) => row.querySelector('.btn-menu-item-text').textContent);

  return {open, shownRows, onDictationClick, sendMenu: menu, menu: () => document.querySelector<HTMLElement>('.menu-send')};
}

describe('the send button\'s menu: Dictation', () => {
  test('a draft with text where the send has options: Dictation among them, and its press starts the dictation', async() => {
    const host = setup({sendOptions: true, canDictate: true});
    const element = await host.open();
    expect(element).not.toBeNull();
    const rows = host.shownRows(element);
    expect(rows).toContain('SpeechToText.FeatureDictationTitle');
    expect(rows).toContain('Chat.Send.WithoutSound');
    const row = Array.from(element.querySelectorAll<HTMLElement>('.btn-menu-item')).find((row) => row.querySelector('.btn-menu-item-text').textContent === 'SpeechToText.FeatureDictationTitle');
    expect(element.classList.contains('active')).toBe(true);
    simulateClickEvent(row);
    expect(host.onDictationClick).toHaveBeenCalledTimes(1);
  });

  test('where the send has no options (scheduled messages, an edit): the menu opens with Dictation alone', async() => {
    const host = setup({sendOptions: false, canDictate: true});
    const element = await host.open();
    expect(element).not.toBeNull();
    expect(host.shownRows(element)).toEqual(['SpeechToText.FeatureDictationTitle']);
  });

  test('no dictation to start: the send\'s options without it, and no menu where there are none either', async() => {
    const withOptions = setup({sendOptions: true, canDictate: false});
    const element = await withOptions.open();
    expect(withOptions.shownRows(element)).not.toContain('SpeechToText.FeatureDictationTitle');
    contextMenuController.close();
    document.body.replaceChildren();

    const none = setup({sendOptions: false, canDictate: false});
    expect(await none.open()).toBeNull();
  });

  describe('the button turned Stop (a bot started streaming) while the menu was being built', () => {
    const holdBuild = (options: {sendOptions: boolean, canDictate: boolean}) => {
      let release: (value: boolean) => void;
      const host = setup(Object.assign(options, {canSendWhenOnline: () => new Promise<boolean>((resolve) => release = resolve)}));
      return {host, release: (value: boolean) => release(value)};
    };

    test('a draft to dictate into: the menu opens with Dictation alone, no send from the Stop button', async() => {
      const options = {sendOptions: true, canDictate: true};
      const {host, release} = holdBuild(options);
      expect(await host.open()).toBeNull();
      options.sendOptions = false;
      release(true);
      await vi.waitFor(() => expect(host.menu()?.classList.contains('active')).toBe(true));
      expect(host.shownRows(host.menu())).toEqual(['SpeechToText.FeatureDictationTitle']);
    });

    test('nothing to dictate either: the stale menu is dropped', async() => {
      const options = {sendOptions: true, canDictate: true};
      const {host, release} = holdBuild(options);
      await host.open();
      options.sendOptions = false;
      options.canDictate = false;
      release(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(host.menu()).toBeNull();
    });
  });

  describe('the composer went to another chat (the same `Chat`, another peer or topic)', () => {
    test('while the menu was being built: it is not shown there', async() => {
      let release: (value: boolean) => void;
      const target = {current: 1};
      const host = setup({sendOptions: true, canDictate: true, target, canSendWhenOnline: () => new Promise<boolean>((resolve) => release = resolve)});
      await host.open();
      target.current = 2;
      release(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(host.menu()).toBeNull();
      expect(host.onDictationClick).not.toHaveBeenCalled();
    });

    test('while it was open: its Dictation acts on nothing and the menu closes', async() => {
      const target = {current: 1};
      const host = setup({sendOptions: true, canDictate: true, target});
      const element = await host.open();
      expect(element.classList.contains('active')).toBe(true);
      target.current = 2;
      const row = Array.from(element.querySelectorAll<HTMLElement>('.btn-menu-item')).find((row) => row.querySelector('.btn-menu-item-text').textContent === 'SpeechToText.FeatureDictationTitle');
      simulateClickEvent(row);
      expect(host.onDictationClick).not.toHaveBeenCalled();
      expect(element.classList.contains('active')).toBe(false);
    });

    test('an opening still being checked for the chat before shows no row of its in the menu opened for this one', async() => {
      let release: (value: boolean) => void;
      const target = {current: 1};
      const options = {sendOptions: true, canDictate: true};
      const host = setup(Object.assign(options, {target, canSendWhenOnline: () => new Promise<boolean>((resolve) => release = resolve)}));
      expect(await host.open()).toBeNull();
      target.current = 2;
      options.sendOptions = false;
      const element = await host.open();
      expect(element.classList.contains('active')).toBe(true);
      expect(host.shownRows(element)).toEqual(['SpeechToText.FeatureDictationTitle']);

      release(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(host.shownRows(element)).toEqual(['SpeechToText.FeatureDictationTitle']);
    });

    test('its owner leaving the target closes it at once (`close`)', async() => {
      const host = setup({sendOptions: true, canDictate: true});
      host.sendMenu.close();
      const element = await host.open();
      expect(element.classList.contains('active')).toBe(true);
      host.sendMenu.close();
      expect(element.classList.contains('active')).toBe(false);
    });
  });
});
