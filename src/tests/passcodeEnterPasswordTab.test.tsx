// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {afterEach, beforeAll, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import {JSX} from 'solid-js';

import type SidebarSlider from '@components/slider';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {flush} from '@/tests/helpers/passwordCheck';

const mocks = vi.hoisted(() => ({tab: undefined as any}));

// * the tabs' imports reach the proxy, which would start the crypto worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/passcode/actions', () => ({usePasscodeActions: () => ({isMyPasscode: async() => false})}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/settingsTabLottieAnimation', () => ({default: (): null => null}));
vi.mock('@components/section', () => ({default: (props: {children?: JSX.Element}): any => <div>{props.children}</div>}));
vi.mock('@components/ripple', () => ({default: () => {}}));

let tabs: typeof import('@components/solidJsTabs/tabs');
let EnterPasswordTab: typeof import('@components/sidebarLeft/tabs/passcodeLock/enterPasswordTab').default;
let setAppSettingsSilent: typeof import('@stores/appSettings').setAppSettingsSilent;

beforeAll(async() => {
  stubBrowserGlobals();
  tabs = await import('@components/solidJsTabs/tabs');
  EnterPasswordTab = (await import('@components/sidebarLeft/tabs/passcodeLock/enterPasswordTab')).default;
  ({setAppSettingsSilent} = await import('@stores/appSettings'));
}, 60_000);

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
});

it('a wrong current passcode is called wrong: there is no second one for it not to match', async() => {
  setAppSettingsSilent('passcode', {enabled: true});
  const slider = {
    getHistory: () => [mocks.tab],
    createTab: () => mocks.tab = {
      middlewareHelper: {onDestroy: () => {}},
      open: async(payload: unknown) => {
        mocks.tab.payload = payload;
      }
    }
  } as unknown as SidebarSlider;
  void tabs.AppPasscodeLockTab.openChecked(slider);
  await flush();

  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <EnterPasswordTab />, container);

  const input = container.querySelector<HTMLInputElement>('input.input-field-input')!;
  input.value = '4321';
  input.dispatchEvent(new Event('input', {bubbles: true}));
  container.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
  await flush();

  // the language pack is not loaded here: a text is its key
  expect(container.querySelector('.input-field label')!.textContent).toBe('PasscodeLock.WrongPasscode');
});
