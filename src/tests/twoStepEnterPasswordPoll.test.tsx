/*
 * Settings → Privacy → Two-Step Verification, the step that asks for the current password: while it is shown it asks
 * the server for the password's state every 10 s (to keep the hint and the SRP parameters current). Once the step is
 * left (its tab closes and its Solid root is disposed, scaffoldSolidJSTab.onCloseAfterTimeout) the asking stops; before,
 * it stopped only when the password was accepted, and every visit left a poll running for the rest of the session.
 */
import {afterEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import {JSX} from 'solid-js';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  getState: vi.fn()
}));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({usePromiseCollector: () => ({collect: vi.fn()})}));
vi.mock('@components/section', () => ({
  default: (props: {children: JSX.Element}) => <div class="section">{props.children}</div>
}));
vi.mock('@components/buttonTsx', () => ({
  default: (props: {children: JSX.Element}) => <button>{props.children}</button>
}));
vi.mock('@components/monkeys/password', () => ({
  default: class PasswordMonkey {
    public container = document.createElement('div');
    public load() {
      return Promise.resolve();
    }
    public remove() {}
  }
}));
vi.mock('@components/passwordInputField', () => ({
  default: class PasswordInputField {
    public container = document.createElement('div');
    public input = document.createElement('input');
    public label = document.createElement('label');
    public value = '';
    public select() {}
  }
}));
vi.mock('@components/sidebarLeft/tabs/2fa/forgotPasswordLink', () => ({
  ForgotPasswordLink: class ForgotPasswordLink {
    public container = document.createElement('div');
    public cleanup() {}
  }
}));
vi.mock('@lib/langPack', () => ({
  default: {
    IntlElement: class IntlElement {
      public element = document.createElement('span');
      public key: string;
      public update() {}
    }
  },
  i18n: (key: string) => document.createTextNode(key)
}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({default: (text: string) => text}));

import TwoStepVerificationEnterPassword from '@components/sidebarLeft/tabs/2fa/enterPassword';

// a password is set, with a hint
const STATE = {_: 'account.password', pFlags: {has_password: true}, hint: 'pet'};

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe('the step that asks for the current 2FA password', () => {
  it('stops asking for the password state once it is left', async() => {
    vi.useFakeTimers();
    mocks.getState.mockResolvedValue(STATE);
    mocks.tab = {
      container: document.createElement('div'),
      payload: {state: STATE},
      managers: {passwordManager: {getState: mocks.getState}},
      slider: {}
    };
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => <TwoStepVerificationEnterPassword />, container);

    expect(mocks.getState).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10e3);
    expect(mocks.getState).toHaveBeenCalledTimes(2);

    dispose();
    await vi.advanceTimersByTimeAsync(60e3);
    expect(mocks.getState).toHaveBeenCalledTimes(2);
  });
});
