import {JSX} from 'solid-js';
import {beforeAll, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  dispose: vi.fn(),
  toastError: vi.fn(),
  getPremiumPromo: vi.fn(),
  getAppConfig: vi.fn(),
  middlewareAlive: true
}));

// * the popup around the content is out of this test: it hands the content the context a popup does
vi.mock('@components/popups/indexTsx', async() => {
  const {createContext} = await import('solid-js');
  const PopupContext = createContext<any>();
  const PopupElement: any = (props: {children?: JSX.Element}) => (
    <PopupContext.Provider value={{
      managers: {
        appPaymentsManager: {getPremiumPromo: mocks.getPremiumPromo},
        apiManager: {getAppConfig: mocks.getAppConfig}
      },
      middlewareHelper: {get: () => () => mocks.middlewareAlive}
    }}>
      {props.children}
    </PopupContext.Provider>
  );
  return {default: PopupElement, PopupContext, usePopupController: () => ({dispose: mocks.dispose}), createPopup: (render: () => JSX.Element) => render()};
});
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, premium: false, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));

stubBrowserGlobals();
let showPremiumPopup: typeof import('@components/popups/premium').default;
beforeAll(async() => {
  ({default: showPremiumPopup} = await import('@components/popups/premium'));
});

describe('the Premium promo', () => {
  it('goes away when it cannot be loaded, instead of staying in the page hidden', async() => {
    const error = {type: 'NETWORK'};
    mocks.getPremiumPromo.mockRejectedValue(error);
    mocks.getAppConfig.mockResolvedValue({});

    // * createPopup builds the popup in place here
    showPremiumPopup();
    await pause(0);

    expect(mocks.toastError).toHaveBeenCalledWith(error, expect.any(String));
    expect(mocks.dispose).toHaveBeenCalled();
  });
});
