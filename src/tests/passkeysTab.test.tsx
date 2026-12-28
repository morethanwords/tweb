// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import {createStore} from 'solid-js/store';
import {JSX} from 'solid-js';
import type {Passkey} from '@layer';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  rows: [] as Array<{element: HTMLElement, contextMenu: {buttons: Array<{text: string, onClick: () => Promise<void>}>}}>,
  confirmationPopup: vi.fn(),
  toastNew: vi.fn(),
  deletePasskey: vi.fn(),
  showPasskeyPopup: vi.fn(),
  captionArgs: [] as any[]
}));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [mocks.tab]
}));

vi.mock('@components/section', () => ({
  default: (props: {children: JSX.Element, captionArgs: any[]}) => {
    mocks.captionArgs = props.captionArgs;
    return <div class="section">{props.children}</div>;
  }
}));

vi.mock('@components/mediaHeader', () => {
  const MediaHeader = (props: {children: JSX.Element}) => <div class="media-header">{props.children}</div>;
  MediaHeader.Sticker = () => <span />;
  MediaHeader.Subtitle = (props: {children: JSX.Element}) => <span>{props.children}</span>;
  return {default: MediaHeader};
});

vi.mock('@components/buttonTsx', () => ({
  default: (props: {text: string}) => <button>{props.text}</button>
}));

vi.mock('@components/popups/passkey', () => ({default: mocks.showPasskeyPopup, createPasskey: vi.fn()}));
vi.mock('@environment/webAuthn', () => ({default: true}));
vi.mock('@stores/appState', () => ({useAppConfig: () => ({passkeys_account_passkeys_max: 5})}));
vi.mock('@helpers/dom/anchorCallback', () => ({default: (callback: () => void) => callback}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers}));

vi.mock('@lib/solidjs/hotReloadGuard', () => {
  const Row = (props: {children: JSX.Element, disabled?: boolean, contextMenu?: any}) => {
    const element = (
      <div class="row" classList={{'is-disabled': props.disabled}}>{props.children}</div>
    ) as HTMLElement;
    mocks.rows.push({element, contextMenu: props.contextMenu});
    return element;
  };
  Row.Icon = () => <span />;
  Row.Title = (props: {children: JSX.Element}) => <div class="row-title">{props.children}</div>;
  Row.Subtitle = Row.Media = (props: {children: JSX.Element}) => <div>{props.children}</div>;

  return {
    useHotReloadGuard: () => ({
      rootScope: {managers: {appAccountManager: {deletePasskey: mocks.deletePasskey}}},
      wrapEmojiText: (text: string) => text,
      wrapAdaptiveCustomEmoji: () => ({container: document.createElement('span')}),
      Row,
      i18n: (key: string) => document.createTextNode(key),
      confirmationPopup: mocks.confirmationPopup,
      formatDate: () => 'a date'
    })
  };
});

import PasskeysTab from '@components/sidebarLeft/tabs/passkeys';

const passkey = (id: string, name: string): Passkey => ({_: 'passkey', id, name, date: 1_700_000_000} as Passkey);

let dispose: (() => void) | undefined;

function mount(list: Passkey[]) {
  const [passkeys, setPasskeys] = createStore(list);
  mocks.tab = {payload: {passkeys, setPasskeys}, close: vi.fn()};
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <PasskeysTab />, container);
  return container;
}

const titles = (container: HTMLElement) => Array.from(container.querySelectorAll('.row-title'), (el) => el.textContent);

async function deleteRow(index: number) {
  const button = mocks.rows[index].contextMenu.buttons.find((button) => button.text === 'Delete');
  expect(button).toBeDefined();
  await button!.onClick();
  await pause(0);
}

beforeEach(() => {
  mocks.rows.length = 0;
  mocks.confirmationPopup.mockResolvedValue(undefined);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe('passkeys tab', () => {
  it('drops the row of a passkey the server deleted', async() => {
    mocks.deletePasskey.mockResolvedValue(true);
    const container = mount([passkey('a', 'Laptop'), passkey('b', 'Phone')]);

    await deleteRow(0);

    expect(mocks.deletePasskey).toHaveBeenCalledWith('a');
    expect(titles(container)).toEqual(['Phone']);
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  it('keeps the row of a passkey the server refused to delete, usable again, and says so', async() => {
    mocks.deletePasskey.mockRejectedValue({type: 'PASSKEY_INVALID'});
    const container = mount([passkey('a', 'Laptop'), passkey('b', 'Phone')]);

    await deleteRow(0);

    expect(titles(container)).toEqual(['Laptop', 'Phone']);
    expect(mocks.rows[0].element.classList.contains('is-disabled')).toBe(false);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  it('says nothing when the account session ended before the answer', async() => {
    mocks.deletePasskey.mockRejectedValue({type: 'MIDDLEWARE'});
    const container = mount([passkey('a', 'Laptop')]);

    await deleteRow(0);

    expect(titles(container)).toEqual(['Laptop']);
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  it.each([
    [4, false],
    [5, true]
  ])('with %i passkeys of 5, "Learn more" knows whether another can be made as the button does', (count, isLimitReached) => {
    const container = mount(Array.from({length: count}, (_, index) => passkey('' + index, 'Key')));

    expect(!container.querySelector('button')).toBe(isLimitReached);
    mocks.captionArgs[0]();
    expect(mocks.showPasskeyPopup).toHaveBeenCalledWith(expect.any(Function), isLimitReached);
  });
});
