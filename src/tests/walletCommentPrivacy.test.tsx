// @vitest-environment ./src/tests/domEnv.ts
import {createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const fake = vi.hoisted(() => ({
  check: undefined as Promise<boolean> | undefined,
  submit: vi.fn<(...args: any[]) => Promise<unknown>>(),
  prepareKey: vi.fn<() => Promise<boolean>>(),
  deviceMode: 'full',
  frame: undefined as ((now: number) => void) | undefined
}));

vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => true}}));
vi.mock('@lib/rootScope', () => ({default: {
  managers: {appPeersManager: {getPeerUsername: async() => 'friend'}},
  addEventListener: () => {},
  removeEventListener: () => {}
}}));
vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => 'Friend'}));
vi.mock('@components/avatarNew', () => ({AvatarNewTsx: (): any => null}));
vi.mock('@components/section', () => ({default: (props: any) => <div>{props.children}</div>}));
vi.mock('@components/rowTsx', () => {
  const Row = (props: any) => <div>{props.children}</div>;
  Row.Title = Row.Subtitle = Row.CheckboxField = (props: any) => <div>{props.children}</div>;
  return {default: Row};
});
vi.mock('@components/checkboxFieldTsx', () => ({default: (): any => null}));
vi.mock('@components/popups/indexTsx', () => {
  const PopupElement = (props: any) => <div>{props.children}</div>;
  PopupElement.Footer = (props: any) => <div>{props.children}</div>;
  PopupElement.FooterButton = (props: any) => (
    <button data-testid="send" disabled={props.disabled} onClick={() => props.callback()} />
  );
  return {default: PopupElement, usePopupContext: () => ({})};
});
vi.mock('@components/wallet/parts', () => ({
  copyWalletAddress: () => {},
  showWalletFeesInfo: () => {},
  WalletHeader: (): any => null,
  WalletHeaderBalance: (): any => null,
  WalletTonAmount: (props: any) => <span>{props.nanos}</span>
}));
vi.mock('@components/wallet/gem', () => ({default: (): any => null}));
vi.mock('@components/wallet/addressGroups', () => ({default: (): any => null}));
vi.mock('@components/wallet/commentField', () => ({
  default: (props: any) => {
    props.handleRef?.({refuse: () => {}});
    return (
      <textarea
        data-testid="comment"
        data-locked={props.lock ? String(props.lock.encrypted) : undefined}
        onDblClick={() => props.lock.onToggle()}
        disabled={props.disabled}
        value={props.value}
        onInput={(e) => props.onInput(e.currentTarget.value)}
      />
    );
  }
}));
vi.mock('@components/wallet/frameLoop', () => ({
  addWalletFrameClient: (client: {frame: (now: number) => void}) => {
    fake.frame = client.frame;
    return () => {};
  }
}));
vi.mock('@components/wallet/sendAnimation', () => ({runWalletSendFlight: () => {}}));
// * the gem, the digits, the drums and the chip's decoding draw: here they draw nothing
vi.mock('@components/wallet/visual/amount/scene', () => ({
  AmountScene: class {
    constructor() {
      throw new Error('no WebGL2 here');
    }
  }
}));
vi.mock('@components/wallet/visual/amount/digits', () => ({
  Digits: class {
    public set() {}
    public tick() {}
    public remeasure() {}
    public destroy() {}
  }
}));
vi.mock('@components/wallet/visual/amount/roll', () => ({
  RollText: class {
    public spinning = false;
    public set() {}
    public spin() {}
    public frame() {}
    public destroy() {}
  }
}));
vi.mock('@components/wallet/visual/amount/matrix', () => ({
  MatrixChip: class {
    public play() {}
    public frame() {
      return false;
    }

    public destroy() {}
  }
}));
vi.mock('@components/wallet/visual/amount/intro', () => ({
  AmountIntroClock: class {
    public frame(): null {
      return null;
    }

    public fastForward() {}
  },
  introAlpha: () => 1,
  introRise: () => 0
}));
vi.mock('@components/wallet/send', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/wallet/send')>(),
  canEncryptCommentTo: () => fake.check,
  loadGaslessRule: async() => () => false,
  isGaslessEligible: async() => false,
  quoteFee: async() => '5000000',
  prepareWalletSendKey: () => fake.prepareKey(),
  submitWalletTransfer: (...args: any[]) => fake.submit(...args),
  showWalletSendError: () => {},
  openWalletRecipientChat: () => {}
}));

import '@helpers/peerIdPolyfill';
import I18n from '@lib/langPack';
import {WalletContext, WalletContextValue} from '@components/wallet/context';
import WalletAmountScreen from '@components/wallet/screens/amount';
import WalletConfirmScreen, {WalletConfirmParams} from '@components/wallet/screens/confirm';
import {COMMENT_PRIVACY_TIMEOUT} from '@components/wallet/send';

const SWAP_SETTLE = 540;
const settle = () => new Promise((resolve) => setTimeout(resolve));

let dispose: (() => void) | undefined;
let answer: (value: boolean) => void;

function prepareAmountScreen() {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class {
    public observe() {}
    public disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(320);
  fake.check = new Promise<boolean>((resolve) => answer = resolve);
  fake.submit = vi.fn(async() => ({id: 'sent'}));
  fake.prepareKey = vi.fn(async() => true);
  fake.deviceMode = 'full';
}

function cleanUpAmountScreen() {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}

async function mountAmountScreen() {
  const container = document.createElement('div');
  document.body.append(container);
  const [rate, setRate] = createSignal(2);
  const store = {
    status: () => ({presence: 'ready', date: 0, state: {balance: '10000000000'}}),
    fiatPerGram: rate,
    currency: () => 'USD',
    config: () => ({minNanos: '1000000'}),
    deviceMode: () => fake.deviceMode
  };
  const context = {store, router: {push: () => {}}, shown: () => true, close: () => {}} as any as WalletContextValue;
  dispose = render(() => (
    <WalletContext.Provider value={context}>
      <WalletAmountScreen
        params={{recipient: {address: 'EQ-recipient', bounce: true, userId: 42 as UserId}} as any}
        active={() => true}
      />
    </WalletContext.Provider>
  ), container);

  fake.frame!(0);
  await vi.advanceTimersByTimeAsync(0);

  const query = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector)!;
  const amount = query<HTMLInputElement>(`input[aria-label="${I18n.format('Wallet.SendAmountLabel', true)}"]`);
  const comment = query<HTMLTextAreaElement>('[data-testid="comment"]');
  return {
    setRate,
    toFiat: () => query<HTMLButtonElement>(`button[aria-label="${I18n.format('Wallet.SendSwitchCurrency', true)}"]`).click(),
    type: (digits: string) => {
      amount.value = digits;
      amount.dispatchEvent(new Event('input', {bubbles: true}));
    },
    comment: (text: string) => {
      comment.value = text;
      comment.dispatchEvent(new Event('input', {bubbles: true}));
    },
    send: () => query<HTMLButtonElement>('[data-testid="send"]').click()
  };
}

describe('a comment sent from the amount screen', () => {
  beforeEach(prepareAmountScreen);
  afterEach(cleanUpAmountScreen);

  it('goes private when its check hangs', async() => {
    const screen = await mountAmountScreen();
    screen.toFiat();
    screen.type('5');
    screen.comment('For the tickets');
    screen.send();
    await vi.advanceTimersByTimeAsync(COMMENT_PRIVACY_TIMEOUT);
    expect(fake.submit).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(SWAP_SETTLE);
    expect(fake.submit).toHaveBeenCalledTimes(1);
    expect(fake.submit.mock.calls[0][1]).toMatchObject({comment: 'For the tickets', encryptComment: true, nanograms: '2500000000'});
  });

  it('is not sent public when the check answers so while the amount rolls into Grams', async() => {
    const screen = await mountAmountScreen();
    screen.toFiat();
    screen.type('5');
    screen.comment('For the tickets');
    screen.send();
    await vi.advanceTimersByTimeAsync(COMMENT_PRIVACY_TIMEOUT);

    answer(false);
    await vi.advanceTimersByTimeAsync(SWAP_SETTLE);
    expect(fake.submit).not.toHaveBeenCalled();

    screen.send();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.submit).toHaveBeenCalledTimes(1);
    expect(fake.submit.mock.calls[0][1]).toMatchObject({comment: 'For the tickets', encryptComment: false});
  });

  it('is not sent public when the check answers so while the key is asked for', async() => {
    fake.deviceMode = 'viewer';
    let keyReady!: (value: boolean) => void;
    fake.prepareKey.mockImplementationOnce(() => new Promise<boolean>((resolve) => keyReady = resolve));
    const screen = await mountAmountScreen();
    screen.type('5');
    screen.comment('For the tickets');
    screen.send();
    await vi.advanceTimersByTimeAsync(COMMENT_PRIVACY_TIMEOUT);
    expect(fake.prepareKey).toHaveBeenCalledTimes(1);

    answer(false);
    keyReady(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.submit).not.toHaveBeenCalled();

    screen.send();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.submit).toHaveBeenCalledTimes(1);
    expect(fake.submit.mock.calls[0][1]).toMatchObject({comment: 'For the tickets', encryptComment: false});
  });
});

describe('a rate that comes while a send is prepared', () => {
  let keyReady: (value: boolean) => void;

  beforeEach(() => {
    prepareAmountScreen();
    fake.deviceMode = 'viewer';
    fake.prepareKey.mockImplementationOnce(() => new Promise<boolean>((resolve) => keyReady = resolve));
  });

  afterEach(cleanUpAmountScreen);

  async function sendAndChangeRate() {
    const screen = await mountAmountScreen();
    screen.toFiat();
    screen.type('5');
    screen.send();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.prepareKey).toHaveBeenCalledTimes(1);
    screen.setRate(4);
    return screen;
  }

  it('does not change what is sent', async() => {
    await sendAndChangeRate();
    keyReady(true);
    await vi.advanceTimersByTimeAsync(SWAP_SETTLE);
    expect(fake.submit).toHaveBeenCalledTimes(1);
    expect(fake.submit.mock.calls[0][1]).toMatchObject({nanograms: '2500000000'});
  });

  it('does not change what is sent once the comment turns out to be private', async() => {
    fake.deviceMode = 'full';
    const screen = await mountAmountScreen();
    screen.toFiat();
    screen.type('5');
    screen.comment('For the tickets');
    screen.send();
    screen.setRate(4);
    answer(true);
    await vi.advanceTimersByTimeAsync(SWAP_SETTLE);
    expect(fake.submit).toHaveBeenCalledTimes(1);
    expect(fake.submit.mock.calls[0][1]).toMatchObject({nanograms: '2500000000', encryptComment: true});
  });

  it('counts for the next press when the key is not given', async() => {
    const screen = await sendAndChangeRate();
    keyReady(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.submit).not.toHaveBeenCalled();

    screen.send();
    await vi.advanceTimersByTimeAsync(SWAP_SETTLE);
    expect(fake.submit).toHaveBeenCalledTimes(1);
    expect(fake.submit.mock.calls[0][1]).toMatchObject({nanograms: '1250000000'});
  });
});

describe('a comment written on the confirmation screen', () => {
  beforeEach(() => {
    fake.check = new Promise<boolean>((resolve) => answer = resolve);
    fake.submit = vi.fn(async() => ({id: 'sent'}));
  });

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  function mount(params: Partial<WalletConfirmParams> = {}) {
    const container = document.createElement('div');
    document.body.append(container);
    const store = {
      status: () => ({presence: 'ready', date: 0}),
      fiatPerGram: () => 0,
      currency: () => 'USD'
    };
    const context = {store, router: {push: () => {}}, shown: () => true, close: () => {}} as any as WalletContextValue;
    dispose = render(() => (
      <WalletContext.Provider value={context}>
        <WalletConfirmScreen params={{recipient: {address: 'EQ-recipient', bounce: true}, nanograms: '1000000000', ...params}} />
      </WalletContext.Provider>
    ), container);

    const comment = container.querySelector<HTMLTextAreaElement>('[data-testid="comment"]')!;
    const button = container.querySelector<HTMLButtonElement>('[data-testid="send"]')!;
    return {
      comment,
      type: (text: string) => {
        comment.value = text;
        comment.dispatchEvent(new Event('input', {bubbles: true}));
      },
      send: () => button.click()
    };
  }

  it('waits for whether it can be private, and goes private when it can', async() => {
    const screen = mount();
    screen.type('For the tickets');
    screen.send();
    await settle();
    expect(fake.submit).not.toHaveBeenCalled();

    answer(true);
    await settle();
    expect(fake.submit).toHaveBeenCalledTimes(1);
    expect(fake.submit.mock.calls[0][1]).toMatchObject({comment: 'For the tickets', encryptComment: true});
  });

  it('is not sent public before the screen said so', async() => {
    const screen = mount();
    screen.type('For the tickets');
    screen.send();
    answer(false);
    await settle();
    expect(fake.submit).not.toHaveBeenCalled();

    screen.send();
    await settle();
    expect(fake.submit).toHaveBeenCalledTimes(1);
    expect(fake.submit.mock.calls[0][1]).toMatchObject({comment: 'For the tickets', encryptComment: false});
  });

  it('goes private when the check hangs', async() => {
    vi.useFakeTimers();
    const screen = mount();
    screen.type('For the tickets');
    screen.send();
    await vi.advanceTimersByTimeAsync(COMMENT_PRIVACY_TIMEOUT - 1);
    expect(fake.submit).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(fake.submit).toHaveBeenCalledTimes(1);
    expect(fake.submit.mock.calls[0][1]).toMatchObject({encryptComment: true});
  });

  it('is kept for the amount screen the person may go back to', () => {
    const onComment = vi.fn();
    mount({onComment}).type('Memo 42');
    expect(onComment).toHaveBeenLastCalledWith('Memo 42', false);
  });

  it('goes back public once its lock was opened', () => {
    const onComment = vi.fn();
    const screen = mount({onComment, canEncrypt: true});
    screen.type('Memo 42');
    screen.comment.dispatchEvent(new MouseEvent('dblclick', {bubbles: true}));
    expect(onComment).toHaveBeenLastCalledWith('Memo 42', true);
  });

  it('waits for nothing when there is none', async() => {
    const screen = mount();
    screen.send();
    await settle();
    expect(fake.submit).toHaveBeenCalledTimes(1);
    expect(fake.submit.mock.calls[0][1]).toMatchObject({comment: undefined});
  });
});
