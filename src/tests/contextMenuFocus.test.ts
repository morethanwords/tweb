import '@/tests/helpers/a11yLayer';
import contextMenuController from '@helpers/contextMenuController';

vi.mock('@environment/touchSupport', () => ({default: false}));

describe('a menu opened from the keyboard', () => {
  let frames: FrameRequestCallback[];
  const runFrame = () => frames.splice(0).forEach((callback) => callback(0));

  beforeEach(() => {
    frames = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
  });

  afterEach(() => {
    contextMenuController.close();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  test('takes the focus once it is visible, however many frames its opening takes; the arrows move in it', () => {
    const trigger = document.createElement('button');
    const menu = document.createElement('div');
    menu.classList.add('btn-menu');
    const items = ['Auto-Detect', 'English'].map((text) => {
      const item = document.createElement('div');
      item.classList.add('btn-menu-item');
      item.setAttribute('role', 'menuitem');
      item.tabIndex = 0;
      item.textContent = text;
      menu.append(item);
      return item;
    });
    document.body.append(trigger, menu);
    trigger.focus();

    // * still hidden for its first frames (its `visibility` transition): the browser refuses the focus there
    let visible = false;
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function(this: HTMLElement, options?: FocusOptions) {
      if(!visible && menu.contains(this)) return;
      focus.call(this, options);
    });

    contextMenuController.openBtnMenu(menu, undefined, trigger);
    for(let i = 0; i < 4; ++i) runFrame();
    expect(document.activeElement).toBe(trigger);

    visible = true;
    runFrame();
    expect(document.activeElement).toBe(items[0]);
    runFrame();
    expect(frames).toHaveLength(0);

    items[0].dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true}));
    expect(document.activeElement).toBe(items[1]);
  });
});
