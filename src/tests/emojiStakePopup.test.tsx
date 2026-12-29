// @vitest-environment ./src/tests/domEnv.ts
import {popupElement} from '@/tests/mocks/popupElement';
import {JSX} from 'solid-js';
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  none: (): any => undefined,
  price: undefined as any,
  presets: [] as any[],
  i18n: vi.fn((_props: any): any => undefined),
  shake: vi.fn()
}));

vi.mock('@components/section', () => ({default: (props: {children?: JSX.Element}) => props.children}));
vi.mock('@components/badge', () => ({default: mocks.none}));
vi.mock('@components/iconTsx', () => ({IconTsx: mocks.none}));
vi.mock('@components/buttonTsx', () => ({
  default: (props: any): JSX.Element => {
    mocks.presets.push(props);
    return undefined;
  }
}));
vi.mock('@components/stargifts/stargiftPriceInputField', () => ({
  StarGiftPriceInputField: (props: any): JSX.Element => {
    mocks.price = props;
    props.instanceRef(inputField);
    return undefined;
  }
}));
vi.mock('@helpers/dom/shake', () => ({default: mocks.shake}));
vi.mock('@components/popups/floatingStarsBalance', () => ({FloatingStarsBalance: mocks.none}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: mocks.i18n}));
vi.mock('@lib/langPack', () => ({i18n: mocks.none, default: {format: (key: string) => key}}));
vi.mock('@stores/appState', () => ({
  useAppConfig: () => ({
    ton_stakedice_stake_amount_min: 100000000,
    ton_stakedice_stake_amount_max: 50000000000,
    ton_stakedice_stake_suggested_amounts: [100000000, 20000000000]
  })
}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));

stubBrowserGlobals();
const inputField = {
  container: document.createElement('div'),
  input: document.createElement('input'),
  setError: vi.fn(),
  setState: vi.fn()
};
let InputState: typeof import('@components/inputField').InputState;
let showEmojiStakePopup: typeof import('@components/popups/emojiStake').default;
beforeAll(async() => {
  ({default: showEmojiStakePopup} = await import('@components/popups/emojiStake'));
  ({InputState} = await import('@components/inputField'));
});

function open(prevStake: string) {
  mocks.presets.length = 0;
  vi.clearAllMocks();
  const onSubmit = vi.fn().mockResolvedValue(true);
  showEmojiStakePopup({
    managers: {} as any,
    info: {
      _: 'messages.emojiGameDiceInfo',
      game_hash: 'hash',
      prev_stake: prevStake,
      current_streak: 0,
      params: [0, 300, 600, 1300, 1600, 2000, 20000]
    },
    onSubmit
  });
  return onSubmit;
}

describe('the stake popup', () => {
  it('opens on the stake of the last throw and submits it to the last nanoton', async() => {
    const onSubmit = open('1234567891');
    expect(mocks.price.value).toBe('1.234567891');

    expect(await popupElement.footerButton.callback()).toBe(true);
    expect(onSubmit.mock.calls.map(([stake]) => stake)).toEqual(['1234567891']);
  });

  it('names no amount on its button', () => {
    open('1234567891');
    mocks.i18n.mockClear();
    void popupElement.footerButton.children;
    expect(mocks.i18n.mock.calls.map(([props]) => ({...props}))).toEqual([{key: 'EmojiStake.SaveAndRoll'}]);
  });

  it('takes the amount of a preset, and sends nothing by it', async() => {
    const onSubmit = open('0');
    mocks.presets[1].onClick();
    expect(mocks.price.value).toBe('20');
    expect(onSubmit).not.toHaveBeenCalled();

    await popupElement.footerButton.callback();
    expect(onSubmit).toHaveBeenCalledWith('20000000000', expect.any(Function));
  });

  it.each([
    ['nothing', ''],
    ['zero', '0'],
    ['less than the minimum', '0.099999999'],
    ['more than the maximum', '50.000000001']
  ])('marks its field on a press with %s in it, until that is changed', (_, value) => {
    const onSubmit = open('0');
    mocks.price.onValueChange(value);
    expect(popupElement.footerButton.disabled).toBeFalsy();
    expect(inputField.setError).not.toHaveBeenCalled();

    expect(popupElement.footerButton.callback()).toBe(false);
    expect(inputField.setError).toHaveBeenCalledOnce();
    expect(mocks.shake).toHaveBeenCalledWith(inputField.container);
    expect(onSubmit).not.toHaveBeenCalled();

    inputField.setState.mockClear();
    mocks.price.onValueChange('1');
    expect(inputField.setState).toHaveBeenCalledWith(InputState.Neutral);
  });

  it.each([['0.1', '100000000'], ['50', '50000000000']])('submits the limit itself: %s', async(value, stake) => {
    const onSubmit = open('0');
    mocks.price.onValueChange(value);

    await popupElement.footerButton.callback();
    expect(onSubmit).toHaveBeenCalledWith(stake, expect.any(Function));
  });

  it('stays open when nothing was sent', async() => {
    const onSubmit = open('1000000000');
    onSubmit.mockResolvedValueOnce(false);

    expect(await popupElement.footerButton.callback()).toBe(false);
  });

  it('tells a send on its way that it was closed', async() => {
    const onSubmit = open('1000000000');
    await popupElement.footerButton.callback();
    const isDiscarded = onSubmit.mock.calls[0][1];
    expect(isDiscarded()).toBe(false);

    popupElement.props.onClose();
    expect(isDiscarded()).toBe(true);
  });
});
