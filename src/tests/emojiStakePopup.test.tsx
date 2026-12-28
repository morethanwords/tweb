// @vitest-environment ./src/tests/domEnv.ts
import {popupElement} from '@/tests/mocks/popupElement';
import {JSX} from 'solid-js';
import '@helpers/peerIdPolyfill';
import deferred from '@/tests/helpers/deferred';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  none: (): any => undefined,
  price: undefined as any,
  presets: [] as any[],
  i18n: vi.fn((_props: any): any => undefined)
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
    return undefined;
  }
}));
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
let showEmojiStakePopup: typeof import('@components/popups/emojiStake').default;
beforeAll(async() => {
  ({default: showEmojiStakePopup} = await import('@components/popups/emojiStake'));
});

function open(prevStake: string) {
  mocks.presets.length = 0;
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

function buttonAmount() {
  mocks.i18n.mockClear();
  void popupElement.footerButton.children;
  const [props] = mocks.i18n.mock.calls.find(([props]) => props.key === 'EmojiStake.SaveAndRoll')!;
  return (props.args[0] as HTMLElement).textContent;
}

describe('the stake popup', () => {
  it('opens on the stake of the last throw and submits it to the last nanoton', async() => {
    const onSubmit = open('1234567891');
    expect(mocks.price.value).toBe('1.234567891');
    expect(buttonAmount()).toContain('1.234567891');

    expect(await popupElement.footerButton.callback()).toBe(true);
    expect(onSubmit.mock.calls.map(([stake]) => stake)).toEqual(['1234567891']);
  });

  it('names on its button what goes, not the digits past a nanoton', async() => {
    const onSubmit = open('0');
    mocks.price.onValueChange('1.0000000019');
    expect(buttonAmount()).toMatch(/ 1\.000000001$/);

    await popupElement.footerButton.callback();
    expect(onSubmit).toHaveBeenCalledWith('1000000001', expect.any(Function));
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
    ['nothing', '', undefined],
    ['zero', '0', 'EmojiStake.Min'],
    ['less than the minimum', '0.099999999', 'EmojiStake.Min'],
    ['more than the maximum', '50.000000001', 'EmojiStake.Max']
  ])('does not submit %s', async(_, value, errorLabel) => {
    const onSubmit = open('0');
    mocks.price.onValueChange(value);

    expect(mocks.price.errorLabel).toBe(errorLabel);
    expect(popupElement.footerButton.disabled).toBe(true);
    expect(await popupElement.footerButton.callback()).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each(['0.1', '50'])('submits the limit itself: %s', (value) => {
    open('0');
    mocks.price.onValueChange(value);

    expect(popupElement.footerButton.disabled).toBe(false);
  });

  it('stays open when nothing was sent', async() => {
    const onSubmit = open('1000000000');
    onSubmit.mockResolvedValueOnce(false);

    expect(await popupElement.footerButton.callback()).toBe(false);
    expect(popupElement.footerButton.disabled).toBe(false);
  });

  it('tells a send on its way that it was closed', async() => {
    const onSubmit = open('1000000000');
    await popupElement.footerButton.callback();
    const isDiscarded = onSubmit.mock.calls[0][1];
    expect(isDiscarded()).toBe(false);

    popupElement.props.onClose();
    expect(isDiscarded()).toBe(true);
  });

  it('submits once while the first press is on its way', async() => {
    const onSubmit = open('1000000000');
    const sent = deferred();
    onSubmit.mockReturnValueOnce(sent.promise);
    const first = popupElement.footerButton.callback();

    expect(await popupElement.footerButton.callback()).toBe(false);
    sent.resolve();
    await first;
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
