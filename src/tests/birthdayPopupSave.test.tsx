// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

const mocks = vi.hoisted(() => ({
  popupFactory: undefined as (() => any) | undefined,
  buttons: {} as Record<string, (e?: any) => any>,
  fields: [] as any[],
  openPrivacy: undefined as (() => void) | undefined,
  openSettingsTab: vi.fn(),
  tab: undefined as any,
  guard: {
    appSidebarLeft: {createTab: (): any => mocks.tab},
    tabs: {AppPrivacyBirthdayTab: class {}}
  }
}));

vi.mock('@lib/langPack', () => ({default: {getIsRTL: () => false, format: (key: string) => key, getDateTimeFormat: () => new Intl.DateTimeFormat('en', {month: 'long'})}}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: (props: any): any => <>{props.args}</>}));
vi.mock('@lib/rootScope', () => ({
  default: {managers: {appPrivacyManager: {getPrivacy: async(): Promise<any[]> => []}}}
}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: mocks.guard}));
vi.mock('@components/openSettingsTab', () => ({default: mocks.openSettingsTab}));
vi.mock('@components/toast', () => ({toastNew: () => {}}));
vi.mock('@components/a11yButton', () => ({
  default: (props: any): any => {
    mocks.openPrivacy = props.onClick;
    return null;
  }
}));
vi.mock('@environment/touchSupport', () => ({default: true}));
vi.mock('@components/emoticonsDropdown/tabs/SuperStickerRenderer', () => ({default: class {}}));
vi.mock('@components/iconTsx', () => ({IconTsx: (): any => null}));
vi.mock('@components/peerTitleTsx', () => ({PeerTitleTsx: (): any => null}));
vi.mock('@components/mediaHeader', () => {
  const MediaHeader = (props: any) => <div>{props.children}</div>;
  // the window is shown once its sticker is ready
  MediaHeader.Sticker = (props: any): any => {
    props.onReady();
    return null;
  };
  MediaHeader.Title = (props: any) => <div>{props.children}</div>;
  MediaHeader.Subtitle = (props: any) => <div>{props.children}</div>;
  return {default: MediaHeader};
});
vi.mock('@helpers/schedulers', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/schedulers')>(),
  doubleRaf: async() => {}
}));
vi.mock('@helpers/appWindow', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/appWindow')>(),
  doubleAppWindowFrame: async() => {}
}));
vi.mock('@components/inputField', () => ({
  default: class InputField {
    public container = document.createElement('div');
    public input = document.createElement('input');
    public value = '';
    constructor() {
      this.container.append(this.input);
      mocks.fields.push(this);
    }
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
import EventListenerBase from '@helpers/eventListenerBase';
import pause from '@helpers/schedulers/pause';
import {setAccountSwitchingTo} from '@lib/accounts/getCurrentAccount';
import deferred from '@/tests/helpers/deferred';

let dispose: () => void;

function renderPopup() {
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => mocks.popupFactory!(), container);
}

async function open(onSave: (date: any) => any) {
  await showBirthdayPopup({initialDate: {_: 'birthday', day: 5, month: 3}, fromProfile: true, onSave});
  renderPopup();
  await pause(0);
}

function enter(day: string, month: string, year: string) {
  const [dayField, monthField, yearField] = mocks.fields.slice(-3);
  for(const [field, value] of [[dayField, day], [yearField, year]]) {
    field.value = value;
    field.input.dispatchEvent(new Event('input'));
  }

  const event = new Event('beforeinput', {cancelable: true});
  monthField.input.dispatchEvent(Object.assign(event, {inputType: 'insertText', data: month}));
}

/** By the link in the window, which closes it */
function goToPrivacy() {
  mocks.openPrivacy!();
  dispose();
  mocks.popupFactory = undefined;
}

beforeEach(() => {
  mocks.tab = {open: () => Promise.resolve(), eventListener: new EventListenerBase()};
  mocks.openSettingsTab.mockReset().mockImplementation(() => mocks.tab);
});

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  mocks.popupFactory = undefined;
  mocks.buttons = {};
  mocks.fields = [];
});

describe('birthday popup', () => {
  it('saves the month tapped in the list without requiring a year', async() => {
    const onSave = vi.fn();
    await showBirthdayPopup({fromProfile: true, enteredDate: {day: 12}, onSave});
    renderPopup();
    const month = mocks.fields[1];
    month.input.focus();
    const options = () => document.querySelectorAll<HTMLElement>('.btn-menu-select.active [role=option]');
    await vi.waitFor(() => expect(options()).toHaveLength(12));
    const april = options()[3];

    // JSDOM does not move focus on mousedown like a browser does.
    if(april.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true}))) {
      month.input.blur();
    }
    if(april.isConnected) april.click();

    expect(month.value).toBe('April');
    expect(document.activeElement).toBe(month.input);
    expect(options()).toHaveLength(0);
    await mocks.buttons.Save();
    expect(onSave).toHaveBeenCalledWith({_: 'birthday', day: 12, month: 4, year: undefined});
  });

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

describe('birthday popup left for who sees the date', () => {
  it('is back with the entered date once the rules are saved', async() => {
    const onSave = vi.fn(async() => true);
    await open(onSave);
    enter('17', '4', '1990');
    goToPrivacy();

    const saved = deferred();
    mocks.tab.eventListener.dispatchEvent('destroyAfter', saved.promise);
    await pause(0);
    expect(mocks.popupFactory).toBeUndefined();

    saved.resolve();
    await vi.waitFor(() => expect(mocks.popupFactory).toBeTruthy());
    renderPopup();
    await mocks.buttons['Save']();
    expect(onSave).toHaveBeenCalledWith({_: 'birthday', day: 17, month: 4, year: 1990});
  });

  it('is left once however many times the link is pressed while the window fades', async() => {
    await open(async() => true);
    mocks.openPrivacy!();
    mocks.openPrivacy!();
    expect(mocks.openSettingsTab).toHaveBeenCalledExactlyOnceWith(mocks.guard.appSidebarLeft, mocks.guard.tabs.AppPrivacyBirthdayTab);
  });

  it('does not come back over another account', async() => {
    await open(async() => true);
    goToPrivacy();
    setAccountSwitchingTo(2);
    mocks.tab.eventListener.dispatchEvent('destroyAfter', Promise.resolve());
    await pause(0);
    setAccountSwitchingTo(undefined);
    expect(mocks.popupFactory).toBeUndefined();
  });
});
