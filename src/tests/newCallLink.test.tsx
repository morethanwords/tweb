// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  clickLinkRow: undefined as (() => void) | undefined,
  isLinkBusy: undefined as (() => boolean) | undefined,
  createConferenceCallLink: vi.fn(),
  showCallLinkPopup: vi.fn(),
  toastNew: vi.fn()
}));

vi.mock('@environment/conferenceCallSupport', () => ({default: true}));
vi.mock('@environment/groupCallSupport', () => ({default: true}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/appSelectPeers', () => ({
  default: class {
    public section = {content: document.createElement('div')};
  }
}));
vi.mock('@components/buttonCorner', () => ({default: () => document.createElement('button')}));
vi.mock('@components/buttonTsx', () => ({default: {Icon: (): any => <button />}}));
vi.mock('@components/groupCall/inviteViaLinkRow', () => ({
  default: (options: {onClick: () => void, busy: () => boolean}) => {
    mocks.clickLinkRow = options.onClick;
    mocks.isLinkBusy = options.busy;
    return document.createElement('div');
  }
}));
vi.mock('@components/call/callLinkPopup', () => ({default: mocks.showCallLinkPopup}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@lib/langPack', () => ({i18n: (key: string) => document.createTextNode(key)}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {}}));

import NewCall from '@components/sidebarLeft/tabs/newCall';

let dispose: () => void;

beforeEach(() => {
  mocks.createConferenceCallLink.mockResolvedValue({call: {id: 1}, link: 'https://t.me/call/a'});
  mocks.tab = {
    container: document.createElement('div'),
    content: document.createElement('div'),
    scrollable: {container: document.createElement('div')},
    managers: {appGroupCallsManager: {createConferenceCallLink: mocks.createConferenceCallLink}},
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    close: vi.fn()
  };
  dispose = render(() => <NewCall />, document.body);
});

afterEach(() => {
  dispose();
  vi.resetAllMocks();
});

describe('a call link from the New Call screen', () => {
  test('a double click creates one call', async() => {
    mocks.clickLinkRow!();
    expect(mocks.isLinkBusy?.()).toBe(true);
    mocks.clickLinkRow!();
    await pause(0);

    expect(mocks.createConferenceCallLink).toHaveBeenCalledTimes(1);
    expect(mocks.showCallLinkPopup).toHaveBeenCalledTimes(1);
  });

  test('can be asked for again after a failure', async() => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    mocks.createConferenceCallLink.mockRejectedValueOnce({type: 'INTERNAL'});
    mocks.clickLinkRow!();
    await pause(0);
    expect(mocks.isLinkBusy?.()).toBe(false);
    mocks.clickLinkRow!();
    await pause(0);

    expect(mocks.showCallLinkPopup).toHaveBeenCalledTimes(1);
  });
});
