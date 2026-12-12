import '@/tests/helpers/a11yLayer';
import {createRoot} from 'solid-js';
import {createButtonMenuSelect} from '@components/buttonMenuSelect';
import contextMenuController from '@helpers/contextMenuController';

vi.mock('@environment/touchSupport', () => ({default: false}));
vi.mock('@components/emoticonsDropdown/tabs/SuperStickerRenderer', () => ({
  default: class SuperStickerRenderer {}
}));

const key = (key: string) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));

describe('button menu select from the keyboard', () => {
  let trigger: HTMLButtonElement, dispose: () => void;

  beforeEach(() => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
  });

  afterEach(() => {
    contextMenuController.close();
    dispose?.();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const open = async(value: string[], searchable?: boolean) => {
    const select = createRoot((disposeRoot) => {
      dispose = disposeRoot;
      return createButtonMenuSelect<string>({
        direction: 'bottom-left',
        onValueChange: () => {},
        optionKey: (option) => option,
        options: ['Latin', 'Latin, Russian', 'Cyrillic'],
        renderOption: ({option}) => option,
        single: true,
        value,
        ...(searchable && {optionSearchText: (option: string) => option})
      });
    });
    await select.open(trigger);
    return [...document.querySelectorAll<HTMLElement>('.btn-menu-select [role="option"]')];
  };

  test('opens on the option chosen, the arrows move between the options, Escape gives the focus back to its trigger', async() => {
    const options = await open(['Latin, Russian']);
    expect(document.activeElement).toBe(options[1]);

    key('ArrowDown');
    expect(document.activeElement).toBe(options[2]);
    key('Home');
    expect(document.activeElement).toBe(options[0]);

    key('Escape');
    expect(document.activeElement).toBe(trigger);
  });

  test('with none chosen, on the first option', async() => {
    const options = await open([]);
    expect(document.activeElement).toBe(options[0]);
  });

  test('a searchable one: the arrows go from its search field into the results and back, Home and End stay the field\'s', async() => {
    const options = await open([], true);
    const search = document.querySelector<HTMLInputElement>('.btn-menu-select .btn-menu-search input');
    search.focus();

    expect(key('Home')).toBe(true);
    expect(document.activeElement).toBe(search);
    key('ArrowDown');
    expect(document.activeElement).toBe(options[0]);
    key('ArrowUp');
    expect(document.activeElement).toBe(search);
    key('ArrowUp');
    expect(document.activeElement).toBe(options[options.length - 1]);
  });
});
