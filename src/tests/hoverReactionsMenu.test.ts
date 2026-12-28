// @vitest-environment ./src/tests/domEnv.ts
import attachHoverReactionsMenu from '@components/chat/hoverReactionsMenu';
import appNavigationController from '@components/appNavigationController';
import {setAppWindow} from '@helpers/appWindow';
import {getMiddleware} from '@helpers/middleware';
import pressKey from '@/tests/helpers/pressKey';

const mocks = vi.hoisted(() => ({reactions: 3, create: vi.fn()}));

vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => false}}));

describe('the strip of reactions the quick reaction button opens', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.reactions = 3;
    mocks.create.mockReset().mockImplementation(() => {
      const widthContainer = document.createElement('div');
      const container = document.createElement('div');
      container.append(...Array.from({length: mocks.reactions}, () => document.createElement('span')));
      widthContainer.append(container);
      return {widthContainer, container, init: async() => {}, rendered: Promise.resolve(), cleanup: vi.fn()};
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  const setup = (message: any = {_: 'message', mid: 1, peerId: 1, pFlags: {}}) => {
    const content = document.createElement('div'), button = document.createElement('div');
    const scrollable = document.createElement('div'), outside = document.createElement('div');
    content.append(button);
    scrollable.append(content);
    document.body.append(scrollable, outside);
    const helper = getMiddleware();
    const onLeave = vi.fn(() => menu.close());
    const menu = attachHoverReactionsMenu({
      chat: {bubbles: {scrollable: {container: scrollable}}, contextMenu: {createReactionsMenu: mocks.create}} as any,
      message,
      button,
      middleware: helper.get(),
      onLeave
    });
    const stay = async(buttons = 0) => {
      button.dispatchEvent(new MouseEvent('mousemove', {buttons}));
      await vi.advanceTimersByTimeAsync(300);
    };
    const over = async(element: Element) => {
      element.dispatchEvent(new MouseEvent('mouseover', {bubbles: true}));
      await vi.advanceTimersByTimeAsync(300);
    };
    const strip = () => document.querySelector('.btn-menu.active');
    return {content, button, scrollable, outside, helper, onLeave, menu, stay, over, strip};
  };

  test('opens once the pointer stays, not as it passes by', async() => {
    const {button, menu, stay, strip} = setup();
    button.dispatchEvent(new MouseEvent('mousemove'));
    await vi.advanceTimersByTimeAsync(100);
    button.dispatchEvent(new MouseEvent('mouseleave'));
    await vi.advanceTimersByTimeAsync(300);
    expect(menu.isOpen()).toBe(false);

    await stay();
    expect(menu.isOpen()).toBe(true);
    expect(strip()).not.toBeNull();
  });

  test.each<[string, () => ReturnType<typeof setup>, number, number]>([
    ['with a mouse button held, a selection of text', () => setup(), 3, 1],
    ['for a message still being sent', () => setup({_: 'message', mid: 1.0001, peerId: 1, pFlags: {local: true}}), 3, 0],
    ['when the button has the only reaction', () => setup(), 1, 0]
  ])('does not open %s', async(_, make, reactions, buttons) => {
    mocks.reactions = reactions;
    const {menu, stay, strip} = make();
    await stay(buttons);
    expect(menu.isOpen()).toBe(false);
    expect(strip()).toBeNull();
  });

  test('stays over the strip, closes away from it and the button', async() => {
    const {content, outside, onLeave, menu, stay, over, strip} = setup();
    await stay();
    await over(strip()!);
    expect(menu.isOpen()).toBe(true);

    await over(content);
    expect(menu.isOpen()).toBe(false);
    expect(onLeave).not.toHaveBeenCalled();

    await stay();
    await over(outside);
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.btn-menu')).toBeNull();
  });

  test('closes as the chat scrolls the button away', async() => {
    const {scrollable, menu, stay} = setup();
    await stay();
    scrollable.dispatchEvent(new Event('scroll'));
    expect(menu.isOpen()).toBe(false);
  });

  test('takes Escape before the chat does, once', async() => {
    const closeChat = vi.fn();
    appNavigationController.pushItem({type: 'chat', onPop: closeChat});
    const {menu, stay} = setup();
    await stay();
    pressKey(document.body, 'Escape');
    expect(menu.isOpen()).toBe(false);
    expect(closeChat).not.toHaveBeenCalled();
    pressKey(document.body, 'Escape');
    expect(closeChat).toHaveBeenCalledTimes(1);
  });

  test('closes as the client moves to another window', async() => {
    const {menu, stay} = setup();
    await stay();
    const frame = document.createElement('iframe');
    document.body.append(frame);
    setAppWindow(frame.contentWindow!);
    expect(menu.isOpen()).toBe(false);
    setAppWindow(window);
  });

  test('opens at the next stay when it could not load', async() => {
    const {menu, stay} = setup();
    const create = mocks.create.getMockImplementation()!;
    mocks.create.mockImplementationOnce(() => ({...create(), init: () => Promise.reject(new Error('MIDDLEWARE'))}));
    await stay();
    expect(menu.isOpen()).toBe(false);
    await stay();
    expect(menu.isOpen()).toBe(true);
    menu.close();
  });

  test('goes with its chat', async() => {
    const {helper, menu, stay} = setup();
    await stay();
    helper.destroy();
    expect(appNavigationController.findItemByType('menu')).toBeUndefined();
    expect(menu.isOpen()).toBe(false);
    expect(document.querySelector('.btn-menu')).toBeNull();
  });
});
