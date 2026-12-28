// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import pause from '@helpers/schedulers/pause';

vi.mock('@components/appSelectPeers', () => ({
  default: class {
    public container = document.createElement('div');
    public multiSelect = 'enabled';
    constructor(options: {appendTo: HTMLElement, onFirstRender: () => void}) {
      options.appendTo.append(this.container);
      setTimeout(options.onFirstRender, 0);
    }
    public setMultiSelectMode() {}
    public checkForTriggers() {}
    public loadFirst() {}
    public destroy() {}
  }
}));

let PopupElement: typeof import('@components/popups/indexTsx')['default'];
let showPickUserPopup: typeof import('@components/popups/pickUser')['default'];

beforeAll(async() => {
  stubComponentGlobals();
  const rootScope = (await import('@lib/rootScope')).default;
  PopupElement = (await import('@components/popups/indexTsx')).default;
  PopupElement.MANAGERS = rootScope.managers = {} as any;
  showPickUserPopup = (await import('@components/popups/pickUser')).default;
}, 120_000);

afterEach(() => {
  PopupElement.POPUPS.slice().forEach((popup) => popup.destroy());
});

test('a second press as the popup closes does not send again', async() => {
  const onSelect = vi.fn(async() => {});
  const popup = showPickUserPopup({onSelect, multiSelect: true});
  await pause(10);

  await popup.finalize();
  await popup.finalize();

  expect(onSelect).toHaveBeenCalledTimes(1);
});

test('a refused send can be tried again', async() => {
  const onSelect = vi.fn(async() => {}).mockRejectedValueOnce(new Error('refused'));
  const popup = showPickUserPopup({onSelect, multiSelect: true});
  await pause(10);

  await expect(popup.finalize()).rejects.toThrow('refused');
  await popup.finalize();

  expect(onSelect).toHaveBeenCalledTimes(2);
});
