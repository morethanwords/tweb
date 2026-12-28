// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

import type {CardSpec} from '@/pages/authFlow';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {flush} from '@/tests/helpers/passwordCheck';
import {SENT_CODE_PHONE} from '@/tests/helpers/sentCode';

const mocks = vi.hoisted(() => ({sendCode: vi.fn()}));

// * the card's imports reach the proxy, which would start the crypto worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/monkeys/tracking', () => ({preloadTrackingMonkey: () => Promise.resolve()}));
vi.mock('@components/languageChangeButton', () => ({default: (): null => null}));
vi.mock('@components/passkeyLoginButton', () => ({default: (): null => null}));
vi.mock('@components/countryInputField', () => ({
  default: class {
    public container = document.createElement('div');
    public value = '';
    public override() {}
    public selectCountryByIso2() {}
  }
}));

vi.mock('@/pages/authFlow', () => ({
  useAuthFlow: () => ({
    accountNumber: 1,
    managers: {
      appAccountManager: {sendCode: mocks.sendCode},
      appStateManager: {pushToState: () => {}},
      apiManager: {getNearestDc: () => new Promise(() => {})}
    },
    navigate: vi.fn(),
    toIm: vi.fn(),
    isLeaving: () => false
  })
}));

let SignInCard: typeof import('@/pages/cards/SignInCard').default;

beforeAll(async() => {
  stubComponentGlobals();
  SignInCard = (await import('@/pages/cards/SignInCard')).default;
}, 60_000);

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

async function mount(spec: Extract<CardSpec, {name: 'signIn'}>) {
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <SignInCard spec={spec} />, container);
  await flush();
  return container;
}

const phoneInput = (container: HTMLElement) => container.querySelector<HTMLElement>('.input-field-phone .input-field-input')!;
const digits = (value: string | null) => (value ?? '').replace(/\D/g, '');

async function submitNumber() {
  const container = await mount({name: 'signIn'});
  const input = phoneInput(container);
  input.textContent = SENT_CODE_PHONE;
  input.dispatchEvent(new Event('input', {bubbles: true}));
  const button = container.querySelector<HTMLButtonElement>('button.btn-color-primary')!;
  button.click();
  await flush();
  return {container, button};
}

describe('sign-in card', () => {
  it('opens with the number that is to be corrected', async() => {
    const container = await mount({name: 'signIn', payload: {phone_number: SENT_CODE_PHONE}});

    expect(digits(phoneInput(container).textContent)).toBe(digits(SENT_CODE_PHONE));
    expect(container.querySelector<HTMLButtonElement>('button.btn-color-primary')!.disabled).toBe(false);
  });

  // the language pack is not loaded here: a text is its key
  it.each([
    ['PHONE_NUMBER_BANNED', 'Login.PhoneNumberBanned SettingsHelp'],
    ['PHONE_NUMBER_FLOOD', 'Login.PhoneNumberFlood'],
    [undefined, 'Error.AnError']
  ])('says a refusal in words, under the number, and may be tried again (%s)', async(type, key) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.sendCode.mockRejectedValue({type});

    const {container, button} = await submitNumber();

    expect(mocks.sendCode).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(key);
    expect(button.textContent).toBe('Login.Next');
    expect(button.disabled).toBe(false);
  });

  it('offers a letter to the support over a banned number', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.sendCode.mockRejectedValue({type: 'PHONE_NUMBER_BANNED'});

    const {container} = await submitNumber();
    const phone = mocks.sendCode.mock.calls[0][0];
    const letter = new URL(container.querySelector<HTMLAnchorElement>('[role="alert"] a')!.href);

    expect(letter.protocol + letter.pathname).toBe('mailto:recover@telegram.org');
    expect(letter.searchParams.get('subject')).toBe(`Banned phone number: ${phone}`);
    expect(letter.searchParams.get('body')).toMatch(
      `I'm trying to use my mobile phone number: ${phone}\nBut Telegram says it's banned. Please help.\n\nApp version: `
    );
    // `+` of a form's encoding would reach the letter as it is
    expect(letter.search).not.toContain('+');
  });
});
