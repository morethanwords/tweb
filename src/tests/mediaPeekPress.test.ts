// @vitest-environment ./src/tests/domEnv.ts
import ListenerSetter from '@helpers/listenerSetter';
import attachMediaPeekListeners from '@components/mediaPeek';

vi.mock('@lib/apiManagerProxy', () => ({default: new Proxy({}, {get: () => vi.fn()})}));
vi.mock('@environment/touchSupport', () => ({default: false}));

test('a touchpad tap ends before media peek starts resolving the source', () => {
  vi.useFakeTimers();
  const element = document.createElement('div');
  document.body.append(element);
  const listenerSetter = new ListenerSetter();
  const getSource = vi.fn(() => undefined);
  attachMediaPeekListeners({listenTo: element, listenerSetter, findTarget: () => element, getSource});

  const press = (duration: number) => {
    element.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, buttons: 1}));
    vi.advanceTimersByTime(duration);
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
  };

  try {
    press(180);
    vi.advanceTimersByTime(500);
    expect(getSource).not.toHaveBeenCalled();

    press(350);
    expect(getSource).toHaveBeenCalledOnce();
  } finally {
    listenerSetter.removeAll();
    element.remove();
    vi.useRealTimers();
  }
});
