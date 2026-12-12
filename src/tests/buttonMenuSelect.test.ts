import {createRoot} from 'solid-js';
import {createButtonMenuSelect} from '@components/buttonMenuSelect';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import {queueAnimationFrames} from '@/tests/helpers/animationFrames';
import Modes from '@config/modes';

vi.mock('@components/emoticonsDropdown/tabs/SuperStickerRenderer', () => ({
  default: class SuperStickerRenderer {}
}));

function dispatchMenuClick(element: HTMLElement) {
  element.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true}));
  if(CLICK_EVENT_NAME !== 'click') {
    element.dispatchEvent(new MouseEvent('click', {bubbles: true}));
  }
}

describe('button menu select', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  test('keeps searchable single menus open for search and closes on an option', async() => {
    vi.spyOn(window, 'requestAnimationFrame')
    .mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    const trigger = document.createElement('button');
    document.body.append(trigger);
    const onValueChange = vi.fn();
    let dispose: () => void;
    const select = createRoot((disposeRoot) => {
      dispose = disposeRoot;
      return createButtonMenuSelect<string>({
        class: 'test-button-menu-select',
        direction: 'top-right',
        onValueChange,
        optionKey: (option) => option,
        optionSearchText: (option) => option,
        options: ['Visual Basic', 'JavaScript'],
        renderOption: ({option}) => option,
        single: true,
        value: []
      });
    });

    await select.open(trigger);
    const menu = document.querySelector<HTMLElement>('.test-button-menu-select');
    const input = menu.querySelector<HTMLInputElement>('.btn-menu-item-input');
    const scrollable = menu.querySelector<HTMLElement>('.btn-menu-search-scrollable');
    expect(menu.classList.contains('active')).toBe(true);
    expect(scrollable.style.height).toBe('74px');

    dispatchMenuClick(input);
    expect(menu.classList.contains('active')).toBe(true);

    input.value = 'visualbasic';
    input.dispatchEvent(new InputEvent('input', {bubbles: true}));
    const optionItems = menu.querySelectorAll<HTMLElement>(
      '.btn-menu-item:not(.btn-menu-search)'
    );
    expect(Array.from(optionItems).map((item) => item.textContent)).toEqual(['Visual Basic']);
    expect(scrollable.style.height).toBe('42px');

    dispatchMenuClick(optionItems[0]);
    expect(onValueChange).toHaveBeenCalledWith(['Visual Basic']);
    expect(menu.classList.contains('active')).toBe(false);

    dispose();
    expect(menu.isConnected).toBe(false);
  });

  test('its options are tab stops only with the a11y layer; their roles and states are there either way', async() => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    const options = async(a11y: boolean, single: boolean) => {
      Modes.a11y = a11y;
      const trigger = document.createElement('button');
      document.body.append(trigger);
      let dispose: () => void;
      const select = createRoot((disposeRoot) => {
        dispose = disposeRoot;
        return createButtonMenuSelect<string>({
          direction: 'bottom-left',
          onValueChange: () => {},
          optionKey: (option) => option,
          options: ['Latin', 'Cyrillic'],
          renderOption: ({option}) => option,
          single,
          value: ['Latin']
        });
      });
      await select.open(trigger);
      const items = [...document.querySelectorAll<HTMLElement>('.btn-menu-select [role="option"]')];
      const read = items.map((item) => [item.getAttribute('tabindex'), item.getAttribute('aria-selected')]);
      dispose();
      document.body.replaceChildren();
      return read;
    };

    try {
      expect(await options(false, true)).toEqual([[null, 'true'], [null, 'false']]);
      expect(await options(false, false)).toEqual([[null, 'false'], [null, 'true'], [null, 'false']]);
      expect(await options(true, true)).toEqual([['0', 'true'], ['0', 'false']]);
    } finally {
      Modes.a11y = false;
    }
  });

  test('cancels an opening menu when its owner is disposed', async() => {
    const {frames: animationFrames} = queueAnimationFrames();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    let dispose: () => void;
    const select = createRoot((disposeRoot) => {
      dispose = disposeRoot;
      return createButtonMenuSelect<string>({
        direction: 'top-right',
        onValueChange: () => {},
        optionKey: (option) => option,
        options: ['JavaScript'],
        renderOption: ({option}) => option,
        single: true,
        value: []
      });
    });

    const opening = select.open(trigger);
    dispose();
    while(animationFrames.length) animationFrames.shift()(0);
    await opening;

    expect(document.querySelector('.btn-menu-select')).toBeNull();
  });

  test('renders one static No results row when search has no matches', async() => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    const trigger = document.createElement('button');
    document.body.append(trigger);
    const onValueChange = vi.fn();
    let dispose: () => void;
    const select = createRoot((disposeRoot) => {
      dispose = disposeRoot;
      return createButtonMenuSelect<string>({
        direction: 'top-right',
        emptyText: 'No results',
        onValueChange,
        optionKey: (option) => option,
        optionSearchText: (option) => option,
        options: ['JavaScript'],
        renderOption: ({option}) => option,
        single: true,
        value: []
      });
    });

    await select.open(trigger);
    const menu = document.querySelector<HTMLElement>('.btn-menu-select');
    const input = menu.querySelector<HTMLInputElement>('.btn-menu-item-input');
    const scrollable = menu.querySelector<HTMLElement>('.btn-menu-search-scrollable');
    input.value = 'missing-language';
    input.dispatchEvent(new InputEvent('input', {bubbles: true}));

    const rows = menu.querySelectorAll<HTMLElement>(
      '.btn-menu-item:not(.btn-menu-search)'
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toBe('No results');
    expect(rows[0].classList.contains('is-static')).toBe(true);
    expect(rows[0].getAttribute('aria-disabled')).toBe('true');
    expect(scrollable.style.height).toBe('42px');
    expect(onValueChange).not.toHaveBeenCalled();

    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);
    dispatchMenuClick(rows[0]);
    expect(document.activeElement).toBe(input);
    expect(menu.classList.contains('active')).toBe(true);
    expect(onValueChange).not.toHaveBeenCalled();

    dispose();
  });
  test('a height-constrained menu chooses its side by its whole height, then is held to that side\'s room', async() => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function(this: HTMLElement) {
      const max = parseFloat(this.style.maxHeight);
      return Number.isNaN(max) ? 200 : Math.min(200, max);
    });
    const trigger = document.createElement('button');
    document.body.append(trigger);
    const {innerHeight} = window;
    const rect = {top: innerHeight - 60, bottom: innerHeight - 20, left: 100, right: 200, width: 100, height: 40, x: 100, y: innerHeight - 60};
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({...rect, toJSON: () => rect} as DOMRect);
    let dispose: () => void;
    const select = createRoot((disposeRoot) => {
      dispose = disposeRoot;
      return createButtonMenuSelect<string>({
        class: 'test-constrained-select',
        direction: 'bottom-left',
        floatingDirection: 'bottom-start',
        floatingOptions: {constrainHeight: true},
        onValueChange: () => {},
        optionKey: (option) => option,
        options: ['Latin', 'Cyrillic'],
        renderOption: ({option}) => option,
        single: true,
        value: []
      });
    });

    await select.open(trigger);
    const menu = document.querySelector<HTMLElement>('.test-constrained-select');
    expect(parseFloat(menu.style.maxHeight)).toBe(rect.top - 8 - 16);
    expect(parseFloat(menu.style.top)).toBe(rect.top - 8 - 200);
    dispose();
  });
});
