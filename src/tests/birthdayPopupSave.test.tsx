import {afterEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

const mocks = vi.hoisted(() => ({
  popupFactory: undefined as (() => any) | undefined,
  buttons: {} as Record<string, (e?: any) => any>
}));

vi.mock('@lib/langPack', () => ({default: {format: (key: string) => key, getDateTimeFormat: () => new Intl.DateTimeFormat('en', {month: 'long'})}}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: (): any => null}));
vi.mock('@lib/rootScope', () => ({
  default: {managers: {appPrivacyManager: {getPrivacy: async(): Promise<any[]> => []}}}
}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {}}));
vi.mock('@components/toast', () => ({toastNew: () => {}}));
vi.mock('@components/a11yButton', () => ({default: (): any => null}));
vi.mock('@components/buttonMenuSelect', () => ({createButtonMenuSelect: () => ({})}));
vi.mock('@components/iconTsx', () => ({IconTsx: (): any => null}));
vi.mock('@components/peerTitleTsx', () => ({PeerTitleTsx: (): any => null}));
vi.mock('@components/mediaHeader', () => {
  const MediaHeader = (props: any) => <div>{props.children}</div>;
  MediaHeader.Sticker = (): any => null;
  MediaHeader.Title = (props: any) => <div>{props.children}</div>;
  MediaHeader.Subtitle = (props: any) => <div>{props.children}</div>;
  return {default: MediaHeader};
});
vi.mock('@helpers/schedulers', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/schedulers')>(),
  doubleRaf: async() => {}
}));
vi.mock('@components/inputField', () => ({
  default: class InputField {
    public container = document.createElement('div');
    public input = document.createElement('input');
    public value = '';
    setValueSilently(value: string) {
      this.value = value;
    }
  }
}));
vi.mock('@components/popups/indexTsx', () => {
  const PopupElement = (props: any) => <div>{props.children}</div>;
  PopupElement.Header = (props: any) => <div>{props.children}</div>;
  PopupElement.CloseButton = (): any => null;
  PopupElement.Body = (props: any) => <div>{props.children}</div>;
  PopupElement.Footer = (props: any) => <div>{props.children}</div>;
  PopupElement.FooterButton = (props: any): any => {
    mocks.buttons[props.langKey] = props.callback;
    return null;
  };
  return {
    default: PopupElement,
    createPopup: (factory: () => any) => {
      mocks.popupFactory = factory;
    }
  };
});

import showBirthdayPopup from '@components/popups/birthday';

let dispose: () => void;

async function open(onSave: (date: any) => any) {
  await showBirthdayPopup({initialDate: {_: 'birthday', day: 5, month: 3}, fromProfile: true, onSave});
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => mocks.popupFactory!(), container);
}

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  mocks.buttons = {};
});

describe('birthday popup', () => {
  it.each(['Save', 'BirthdayPopup.Remove'])('%s stays open when the server refuses', async(key) => {
    await open(async() => false);
    expect(await mocks.buttons[key]()).toBe(false);
  });

  it('closes when the date is saved without an answer', async() => {
    await open(async() => undefined);
    expect(await mocks.buttons['Save']()).not.toBe(false);
  });

  it('closes once the date is saved', async() => {
    await open(async() => true);
    expect(await mocks.buttons['Save']()).not.toBe(false);
    expect(await mocks.buttons['BirthdayPopup.Remove']()).not.toBe(false);
  });
});
