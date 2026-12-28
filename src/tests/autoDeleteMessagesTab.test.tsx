// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import type {JSX} from 'solid-js';
import pause from '@helpers/schedulers/pause';
import apiError from '@/tests/helpers/apiError';
import deferred from '@/tests/helpers/deferred';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  guard: undefined as any,
  toastNew: vi.fn()
}));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/solidJsTabs/tabs', () => ({}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({useHotReloadGuard: () => mocks.guard}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: (): null => null}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/wrappers/wrapDuration', () => ({wrapFormattedDuration: () => document.createTextNode('')}));
vi.mock('@components/saveButton', () => ({
  default: (props: {onClick: () => void}) => <button class="save-button" onClick={() => props.onClick()} />
}));
vi.mock('@components/section', () => ({default: (props: {children: JSX.Element}) => <div>{props.children}</div>}));
vi.mock('@components/settingsTabLottieAnimation', () => ({default: (): null => null}));
vi.mock('@components/radioFieldTsx', () => ({
  default: (props: {value: string, onChange: (checked: boolean) => void}) => (
    <button data-period={props.value} onClick={() => props.onChange(true)} />
  )
}));
vi.mock('@components/sidebarLeft/tabs/autoDeleteMessages/customTimePopup', () => ({default: vi.fn()}));
vi.mock('@components/applyAutoDeleteToChats', () => ({default: vi.fn()}));

import AutoDeleteMessages from '@components/sidebarLeft/tabs/autoDeleteMessages';
import {oneMonthInSeconds, oneWeekInSeconds} from '@lib/constants';

const pick = (period: number) => document.querySelector<HTMLElement>(`[data-period="${period}"]`)!.click();
const save = () => document.querySelector<HTMLElement>('.save-button')!.click();

describe('the auto-delete period for new chats', () => {
  let saving: ReturnType<typeof deferred<void>>;
  let dispose: () => void;
  const setDefaultAutoDeletePeriod = vi.fn(() => saving.promise);
  const onSaved = vi.fn();
  const close = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    saving = deferred();
    const managers = {appPrivacyManager: {setDefaultAutoDeletePeriod}};
    const Row: any = (props: {children: JSX.Element}) => <div>{props.children}</div>;
    Row.RadioField = Row.Title = Row;
    Row.Icon = (): null => null;
    mocks.guard = {Row, i18n: () => document.createTextNode(''), rootScope: {managers}, confirmationPopup: async() => {}};
    mocks.tab = {
      header: document.body.appendChild(document.createElement('div')),
      payload: {period: 0, onSaved},
      managers,
      close
    };
    dispose = render(() => <AutoDeleteMessages />, document.body.appendChild(document.createElement('div')));
  });

  afterEach(() => {
    dispose();
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  test('another one picked while it is being saved is not lost: the screen stays for it', async() => {
    pick(oneWeekInSeconds);
    save();
    pick(oneMonthInSeconds);
    saving.resolve();
    await pause(0);

    expect(setDefaultAutoDeletePeriod.mock.calls).toEqual([[oneWeekInSeconds]]);
    expect(onSaved.mock.calls).toEqual([[oneWeekInSeconds]]);
    expect(close).not.toHaveBeenCalled();

    save();
    await pause(0);
    expect(setDefaultAutoDeletePeriod).toHaveBeenLastCalledWith(oneMonthInSeconds);
    expect(onSaved).toHaveBeenLastCalledWith(oneMonthInSeconds);
    expect(close).toHaveBeenCalledOnce();
  });

  test('another one picked while it is being saved is saved too when the screen is left with "Save"', async() => {
    pick(oneWeekInSeconds);
    save();
    pick(oneMonthInSeconds);
    await mocks.tab.isConfirmationNeededOnClose();

    expect(setDefaultAutoDeletePeriod.mock.calls).toEqual([[oneWeekInSeconds], [oneMonthInSeconds]]);
  });

  test('refused by the server: said so, and the screen stays with the choice', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    pick(oneWeekInSeconds);
    save();
    saving.reject(apiError('INTERNAL'));
    await pause(0);

    expect(close).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledOnce();
  });
});
