import {setAppWindow} from '@helpers/appWindow';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

/**
 * The grid lays its tiles out on the next frame. While the client is in a Document PiP window the tab behind it is
 * hidden and its frames do not come, so the frame has to be the PiP window's.
 */

vi.mock('@lib/rootScope', () => ({default: {addEventListener: vi.fn(), removeEventListener: vi.fn()}}));
vi.mock('@lib/apiManagerProxy', () => ({default: new Proxy({}, {get: () => () => {}})}));
vi.mock('@lib/calls/groupCallInstance', () => ({default: class {}}));

let GroupCallVideoGrid: typeof import('@components/groupCall/videoGrid').default;

beforeAll(async() => {
  stubBrowserGlobals();
  GroupCallVideoGrid = (await import('@components/groupCall/videoGrid')).default;
});

afterEach(() => {
  setAppWindow(window);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function makeGrid() {
  const instance: any = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    watchSpeaking: () => () => {},
    participants: new Promise(() => {}),
    pinnedSource: undefined
  };
  return new GroupCallVideoGrid({instance, listenerSetter: new ListenerSetter(), onCountChange: vi.fn()});
}

describe('group call video grid in Document PiP', () => {
  it('schedules its layout on the frame of the PiP window', () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const pipWindow = frame.contentWindow;
    const pipFrame = vi.fn(() => 1);
    pipWindow.requestAnimationFrame = pipFrame as any;
    pipWindow.cancelAnimationFrame = vi.fn();
    const tabFrame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);

    const grid = makeGrid();

    setAppWindow(pipWindow);
    grid.relayout();
    expect(pipFrame).toHaveBeenCalledTimes(1);
    expect(tabFrame).not.toHaveBeenCalled();

    grid.destroy();
    expect(pipWindow.cancelAnimationFrame).toHaveBeenCalledWith(1);
  });

  it('asks the tab for the frame again when the PiP window closes before the one asked of it came', () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const pipWindow = frame.contentWindow;
    pipWindow.requestAnimationFrame = vi.fn(() => 1) as any;
    pipWindow.cancelAnimationFrame = vi.fn();
    const tabFrame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 2);

    const grid = makeGrid();

    setAppWindow(pipWindow);
    grid.relayout();
    setAppWindow(window);
    expect(pipWindow.cancelAnimationFrame).toHaveBeenCalledWith(1);
    expect(tabFrame).toHaveBeenCalledTimes(1);

    grid.destroy();
  });
});
