// @vitest-environment ./src/tests/domEnv.ts
import {JSX} from 'solid-js';
import {render} from 'solid-js/web';
import pause from '@helpers/schedulers/pause';
import Modes from '@config/modes';
import type {AiComposeTone} from '@layer';

const mocks = vi.hoisted(() => ({
  fetchExample: vi.fn(),
  toastError: vi.fn()
}));

vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({
    rootScope: {managers: {aiTonesManager: {fetchExample: mocks.fetchExample}}},
    useAppConfig: () => ({aicompose_tone_examples_num: 3}),
    wrapRichText: (text: string) => text
  })
}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@components/ripple', () => ({default: vi.fn()}));
vi.mock('@components/autoHeight', () => ({AutoHeight: (props: {children: JSX.Element}) => <div>{props.children}</div>}));
vi.mock('@components/emojiDocumentIcon', () => ({default: (): null => null}));
vi.mock('@components/iconTsx', () => ({IconTsx: () => <span />}));
vi.mock('@components/mediaHeader', () => {
  const Part = (props: {children?: JSX.Element}) => <div>{props.children}</div>;
  return {default: Object.assign(Part, {Sticker: Part, Title: Part, Subtitle: Part})};
});
vi.mock('@components/popups/indexTsx', () => {
  const Part = (props: {children?: JSX.Element}) => <div>{props.children}</div>;
  return {default: Object.assign((props: {children?: JSX.Element}) => <div>{props.children}</div>, {
    Header: Part,
    Body: Part,
    Footer: Part,
    FooterButton: Part,
    CloseButton: (): null => null
  })};
});
vi.mock('@components/scrollable2', () => ({default: (props: {children: JSX.Element}) => <div>{props.children}</div>}));
vi.mock('@components/skeleton', () => ({Skeleton: {Div: () => <div data-skeleton />}}));
vi.mock('@components/space', () => ({default: (): null => null}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: (props: {key: string}) => <span data-key={props.key} />}));
vi.mock('solid-transition-group', () => ({Transition: (props: {children: JSX.Element}) => <>{props.children}</>}));
vi.mock('@components/popups/aiEditorPopup/creatorLink', () => ({CreatorLink: (): null => null}));
vi.mock('@components/popups/aiEditorPopup/limits', () => ({useMaxSavedTones: () => () => 5}));

import ViewTonePopup from '@components/popups/aiEditorPopup/viewTonePopup/ViewTonePopup';

const makeExample = (name: string) => ({
  _: 'aiComposeToneExample',
  from: {_: 'textWithEntities', text: `${name} before;`, entities: [] as any[]},
  to: {_: 'textWithEntities', text: `${name} after;`, entities: [] as any[]}
});

function openTone(example_english?: ReturnType<typeof makeExample>) {
  const container = document.createElement('div');
  document.body.append(container);
  const tone = {_: 'aiComposeTone', pFlags: {}, id: '1', access_hash: '2', title: 'Tone', example_english} as any as AiComposeTone.aiComposeTone;
  const dispose = render(() => <ViewTonePopup tone={tone} isSaved={false} savedTones={0} />, container);
  onTestFinished(() => {
    dispose();
    container.remove();
  });

  return {
    text: () => container.textContent,
    isLoading: () => !!container.querySelector('[data-skeleton]'),
    another: async() => {
      container.querySelector('[data-key="AiEditor.ViewStyle.AnotherExample"]')!.parentElement!.click();
      await pause(0);
    }
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('an example of a style that could not be had', () => {
  const error = {type: 'NETWORK'};

  test('the first one: says so, stops loading, and is asked for again on the next press', async() => {
    mocks.fetchExample.mockRejectedValueOnce(error).mockResolvedValue(makeExample('first'));
    const popup = openTone();
    expect(popup.isLoading()).toBe(true);
    await pause(0);

    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(error, expect.any(String), expect.anything());
    expect(popup.isLoading()).toBe(false);

    await popup.another();
    expect(popup.text()).toBe('Tonefirst before;first after;');
    const [failed, repeated] = mocks.fetchExample.mock.calls;
    expect(repeated[1]).toBe(failed[1]);
  });

  test('it can be asked for again from the keyboard with the a11y layer', () => {
    Modes.a11y = true;
    onTestFinished(() => {
      Modes.a11y = false;
    });
    openTone(makeExample('first'));
    expect(document.querySelector('[data-key="AiEditor.ViewStyle.AnotherExample"]')!.closest('button')).not.toBeNull();
  });

  test('another one: leaves the one shown, and is asked for again on the next press', async() => {
    mocks.fetchExample.mockRejectedValueOnce(error).mockResolvedValue(makeExample('second'));
    const popup = openTone(makeExample('first'));

    await popup.another();
    expect(mocks.toastError).toHaveBeenCalledOnce();
    expect(popup.isLoading()).toBe(false);
    expect(popup.text()).toBe('Tonefirst before;first after;');

    await popup.another();
    expect(popup.text()).toBe('Tonesecond before;second after;');
    const [failed, repeated] = mocks.fetchExample.mock.calls;
    expect(repeated[1]).toBe(failed[1]);
  });
});
