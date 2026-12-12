import OverlayClickHandler from '@helpers/overlayClickHandler';
import '@/tests/helpers/a11yLayer';

vi.mock('@environment/touchSupport', () => ({default: false}));

describe('OverlayClickHandler', () => {
  test('an overlay that only informs closes on a keyboard press and lets it through', () => {
    const toast = document.createElement('div');
    const button = document.createElement('button');
    document.body.append(toast, button);
    const handler = new OverlayClickHandler(undefined, false, true);
    const toggles: boolean[] = [];
    handler.addEventListener('toggle', (open) => void toggles.push(open));

    handler.open(toast);
    const keyboardPress = new MouseEvent('click', {bubbles: true, cancelable: true, detail: 0});
    button.dispatchEvent(keyboardPress);
    expect(keyboardPress.defaultPrevented).toBe(false);
    expect(toggles).toEqual([true, false]);

    handler.open(toast);
    const pointerClick = new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1});
    button.dispatchEvent(pointerClick);
    expect(pointerClick.defaultPrevented).toBe(true);
    expect(toggles).toEqual([true, false, true, false]);

    toast.remove();
    button.remove();
  });

  test('any other overlay still takes the press that closes it', () => {
    const menu = document.createElement('div');
    const button = document.createElement('button');
    document.body.append(menu, button);
    const handler = new OverlayClickHandler();

    handler.open(menu);
    const keyboardPress = new MouseEvent('click', {bubbles: true, cancelable: true, detail: 0});
    button.dispatchEvent(keyboardPress);
    expect(keyboardPress.defaultPrevented).toBe(true);

    menu.remove();
    button.remove();
  });
});
