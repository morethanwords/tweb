// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import {setAccountSwitchingTo} from '@lib/accounts/getCurrentAccount';
import {setAppStateSilent} from '@stores/appState';
import type {User} from '@layer';
import {mobileEnv} from '@/tests/mocks/userAgent';
import deferred from '@/tests/helpers/deferred';

const mocks = vi.hoisted(() => ({
  popupFactory: undefined as (() => any) | undefined,
  context: undefined as any,
  telInputField: undefined as any,
  noteInputField: undefined as any,
  toastNew: vi.fn(),
  toastError: vi.fn(),
  copyTextToClipboard: vi.fn(),
  showPeerProfilePopup: vi.fn(),
  setInnerPeer: vi.fn()
}));

vi.mock('@lib/langPack', () => ({
  default: {format: (key: string, _plain: boolean, args: string[] = []) => [key, ...args].join(' ')},
  i18n: (key: string, args: Node[] = []) => {
    const span = document.createElement('span');
    span.append(key, ...args);
    return span;
  }
}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {showPeerProfilePopup: mocks.showPeerProfilePopup, appImManager: {setInnerPeer: mocks.setInnerPeer}}
}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@helpers/clipboard', () => ({copyTextToClipboard: mocks.copyTextToClipboard}));
vi.mock('@helpers/dom/clickEvent', async() => {
  const {attachPlainClickEvent} = await import('@/tests/helpers/domMocks');
  return {attachClickEvent: attachPlainClickEvent};
});
vi.mock('@components/popups/indexTsx', () => {
  const PopupElement = (props: any) => <div>{props.children}</div>;
  PopupElement.Header = (props: any) => <div>{props.children}</div>;
  PopupElement.CloseButton = (): any => null;
  PopupElement.Title = (): any => null;
  return {
    default: PopupElement,
    usePopupContext: () => mocks.context,
    createPopup: (factory: () => any) => {
      mocks.popupFactory = factory;
    }
  };
});
vi.mock('@components/editPeer', () => ({
  default: class {
    public avatarElem = {node: document.createElement('div'), render() {}};
    lockWithPromise() {}
  }
}));

vi.mock('@components/inputField', () => ({
  default: class {
    public container = document.createElement('div');
    public input = document.createElement('input');
    public value = '';
    constructor(public options: any) {
      this.container.append(this.input);
    }
  }
}));
vi.mock('@components/telInputField', () => ({
  default: class {
    public container = document.createElement('div');
    public input = document.createElement('input');
    private text = '';
    constructor(public options: any) {
      mocks.telInputField = this;
    }

    get value() {
      return this.text;
    }

    // * the field tells of a value set from code as of a typed one
    set value(value: string) {
      this.type(value);
    }

    type(value: string, leftPattern = '', code?: {country_code: string, patterns: string[]}) {
      this.text = value;
      this.options.onInput?.({leftPattern, code});
    }
  }
}));
vi.mock('@components/inputFieldEmoji', () => ({
  InputFieldEmoji: class {
    public container = document.createElement('div');
    public input = document.createElement('input');
    public text = '';
    public valid = true;
    public cleanup = vi.fn();
    constructor(public options: any) {
      this.container.dataset.note = '';
      this.container.append(this.input);
      mocks.noteInputField = this;
    }

    isValid() {
      return this.valid;
    }

    isEmpty() {
      return !this.text;
    }

    get richValue() {
      return {_: 'textWithEntities', text: this.text, entities: [] as any[]};
    }
  }
}));

import showCreateContactPopup from '@components/popups/createContact';

const PHONE = '+1 555 010 0100';
const USER_ID = 10 as UserId;
const stranger: User.user = {_: 'user', id: USER_ID, first_name: 'Anna', pFlags: {}};
const contact: User.user = {...stranger, pFlags: {contact: true}};

let container: HTMLElement;
let dispose: VoidFunction | undefined;
let resolvePhone: ReturnType<typeof vi.fn<(phone: string) => Promise<User.user>>>;
let importContact: ReturnType<typeof vi.fn>;

const status = () => container.querySelector('[role="status"]')!;
const noteShown = () => !!container.querySelector('[data-note]');
const checking = () => !!mocks.telInputField.container.querySelector('.preloader');
const add = () => container.querySelector('button')!.click();
const waitForCheck = () => vi.advanceTimersByTimeAsync(3000);
const open = (prefill?: Parameters<typeof showCreateContactPopup>[0]) => {
  dispose?.();
  container?.remove();
  showCreateContactPopup(prefill);
  container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => mocks.popupFactory!(), container);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mobileEnv.isMobile = mobileEnv.isAppleMobile = false;
  setAppStateSilent('appConfig', {contact_note_length_limit: 50} as any);
  resolvePhone = vi.fn();
  importContact = vi.fn().mockResolvedValue(USER_ID);
  mocks.context = {
    middlewareHelper: getMiddleware(),
    managers: {appUsersManager: {resolvePhone, importContact, getSelf: async() => ({})}},
    hide: vi.fn(),
    setBtnConfirmOnEnter() {}
  };

  open();
});

afterEach(() => {
  setAccountSwitchingTo(undefined);
  dispose?.();
  dispose = undefined;
  mocks.context.middlewareHelper.destroy();
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('the number of a new contact', () => {
  it('is looked up once the typing has stopped for two seconds or more', async() => {
    resolvePhone.mockResolvedValue(stranger);
    mocks.telInputField.type('+1 555 010 010', '\u2012');
    await vi.advanceTimersByTimeAsync(1900);
    mocks.telInputField.type(PHONE);
    await vi.advanceTimersByTimeAsync(1900);
    expect(resolvePhone).not.toHaveBeenCalled();

    await waitForCheck();
    expect(resolvePhone.mock.calls).toEqual([['15550100100']]);
  });

  it('is looked up at once when it is as long as its country\'s numbers are', async() => {
    resolvePhone.mockResolvedValue(stranger);
    const code = {country_code: '1', patterns: ['XXX XXX XXXX']};
    mocks.telInputField.type('+1 555 010 010', '\u2012', code);
    await vi.advanceTimersByTimeAsync(200);
    expect(resolvePhone).not.toHaveBeenCalled();

    mocks.telInputField.type(PHONE, '', code);
    await vi.advanceTimersByTimeAsync(200);
    expect(resolvePhone.mock.calls).toEqual([['15550100100']]);
  });

  it('is not looked up while it is a country code or far from complete', async() => {
    mocks.telInputField.type('+1', ' \u2012\u2012\u2012 \u2012\u2012\u2012 \u2012\u2012\u2012\u2012');
    await waitForCheck();
    mocks.telInputField.type('+1 555 01', '\u2012 \u2012\u2012\u2012\u2012');
    await waitForCheck();
    expect(resolvePhone).not.toHaveBeenCalled();
  });

  it('is not asked about twice in a row', async() => {
    resolvePhone.mockResolvedValue(stranger);
    mocks.telInputField.type(PHONE);
    await waitForCheck();
    mocks.telInputField.type(PHONE.replace(/ /g, ''));
    await waitForCheck();
    expect(resolvePhone).toHaveBeenCalledTimes(1);
    expect(status().textContent).toBe('NewContact.Phone.OnTelegram');
  });

  it('shows a spinner from the request to its answer', async() => {
    const answer = deferred<User.user>();
    resolvePhone.mockReturnValue(answer.promise);
    mocks.telInputField.type(PHONE);
    expect(checking()).toBe(false);
    await waitForCheck();
    expect(checking()).toBe(true);
    answer.resolve(stranger);
    await vi.advanceTimersByTimeAsync(0);
    expect(checking()).toBe(false);
  });

  it('known to be of someone is not asked about until it is changed', async() => {
    resolvePhone.mockRejectedValue({type: 'PHONE_NOT_OCCUPIED'});
    open({phone: PHONE, user: stranger});
    await waitForCheck();
    expect(resolvePhone).not.toHaveBeenCalled();
    expect(status().textContent).toBe('NewContact.Phone.OnTelegram');
    expect(noteShown()).toBe(true);

    mocks.telInputField.type('+1 555 010 0101');
    await waitForCheck();
    expect(resolvePhone.mock.calls).toEqual([['15550100101']]);
    expect(status().textContent).toBe('NewContact.Phone.NotOnTelegram');
  });

  it('that is not on Telegram offers a copy of the invitation and no note', async() => {
    resolvePhone.mockRejectedValue({type: 'PHONE_NOT_OCCUPIED'});
    mocks.telInputField.type(PHONE);
    await waitForCheck();
    expect(status().textContent).toBe('NewContact.Phone.NotOnTelegram');
    expect(noteShown()).toBe(false);

    status().querySelector('a')!.click();
    expect(mocks.copyTextToClipboard).toHaveBeenCalledWith('NewContact.InviteText https://telegram.org/dl');
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'TextCopied'});
  });

  it.each([
    ['Android', false, '?'],
    ['iOS', true, '&']
  ])('that is not on Telegram is written an SMS with the invitation on %s', async(_name, isAppleMobile, separator) => {
    mobileEnv.isMobile = true;
    mobileEnv.isAppleMobile = isAppleMobile;
    resolvePhone.mockRejectedValue({type: 'PHONE_NOT_OCCUPIED'});
    mocks.telInputField.type(PHONE);
    await waitForCheck();
    expect(status().querySelector('a')!.getAttribute('href'))
    .toBe(`sms:+15550100100${separator}body=NewContact.InviteText%20https%3A%2F%2Ftelegram.org%2Fdl`);
  });

  it('of a contact leads to their profile', async() => {
    resolvePhone.mockResolvedValue(contact);
    mocks.telInputField.type(PHONE);
    await waitForCheck();
    expect(status().textContent).toBe('NewContact.Phone.InContacts');

    const addOnEnter = vi.fn();
    document.body.addEventListener('keydown', addOnEnter, {once: true});
    status().querySelector('a')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    document.body.removeEventListener('keydown', addOnEnter);
    expect(addOnEnter).not.toHaveBeenCalled();

    status().querySelector('a')!.click();
    expect(mocks.context.hide).toHaveBeenCalled();
    expect(mocks.showPeerProfilePopup).toHaveBeenCalledWith({peerId: USER_ID.toPeerId(false)});
  });

  it('says nothing when the lookup fails for another reason', async() => {
    resolvePhone.mockRejectedValue({type: 'FLOOD_WAIT_30'});
    mocks.telInputField.type(PHONE);
    await waitForCheck();
    expect(resolvePhone).toHaveBeenCalledTimes(1);
    expect(status().textContent).toBe('');
    expect(noteShown()).toBe(false);

    resolvePhone.mockResolvedValue(stranger);
    mocks.telInputField.type('+1 555 010 010', '\u2012');
    mocks.telInputField.type(PHONE);
    await waitForCheck();
    expect(status().textContent).toBe('NewContact.Phone.OnTelegram');
  });

  it('changed meanwhile does not get the answer for the old one', async() => {
    const answer = deferred<User.user>();
    resolvePhone.mockReturnValueOnce(answer.promise);
    mocks.telInputField.type(PHONE);
    await waitForCheck();
    mocks.telInputField.type('+1 555 010 0101');
    answer.resolve(contact);
    await vi.advanceTimersByTimeAsync(0);
    expect(status().textContent).toBe('');
  });
});

describe('adding a new contact', () => {
  it.each([false, true])('opens the imported user from Contacts (phone lookup complete: %s)', async(complete) => {
    open({openAfter: true});
    resolvePhone.mockResolvedValue(stranger);
    mocks.telInputField.type(PHONE);
    if(complete) await waitForCheck();
    add();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.context.hide).toHaveBeenCalledOnce();
    expect(mocks.setInnerPeer).toHaveBeenCalledExactlyOnceWith({peerId: USER_ID.toPeerId(false)});
  });

  it.each(['closed', 'switching accounts', 'shared contact'])('does not open a chat when %s', async(state) => {
    const answer = deferred<UserId>();
    importContact.mockReturnValue(answer.promise);
    open(state === 'shared contact' ? {phone: PHONE, user: stranger} : {openAfter: true});
    add();
    if(state === 'closed') mocks.context.destroyed = true;
    if(state === 'switching accounts') setAccountSwitchingTo(2);
    answer.resolve(USER_ID);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });

  it('does not wait for the lookup', () => {
    mocks.telInputField.type(PHONE);
    add();
    expect(importContact).toHaveBeenCalledWith('', '', PHONE, undefined);
  });

  it('that the server refuses is told of, and the form stays', async() => {
    open({openAfter: true});
    const refusal = {type: 'FLOOD_WAIT_30'};
    importContact.mockRejectedValue(refusal);
    add();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.toastError).toHaveBeenCalledWith(refusal, expect.any(String), mocks.context.managers);
    expect(mocks.context.hide).not.toHaveBeenCalled();
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });

  it('sends the note of a number on Telegram, held to the server\'s limit', async() => {
    resolvePhone.mockResolvedValue(stranger);
    mocks.telInputField.type(PHONE);
    await waitForCheck();
    expect(noteShown()).toBe(true);
    expect(mocks.noteInputField.options.maxLength).toBe(50);

    mocks.noteInputField.text = 'Met in Rome';
    mocks.noteInputField.valid = false;
    add();
    expect(importContact).not.toHaveBeenCalled();

    mocks.noteInputField.valid = true;
    add();
    expect(importContact).toHaveBeenCalledWith('', '', PHONE, {_: 'textWithEntities', text: 'Met in Rome', entities: []});
  });

  it('keeps what was written when the number turns out to be of someone else', async() => {
    resolvePhone.mockResolvedValue(stranger);
    mocks.telInputField.type(PHONE);
    await waitForCheck();
    mocks.noteInputField.text = 'Met in Rome';
    resolvePhone.mockResolvedValue({...stranger, id: 11 as UserId});
    mocks.telInputField.type('+1 555 010 0101');
    await waitForCheck();
    expect(noteShown()).toBe(true);
    add();
    expect(importContact).toHaveBeenCalledWith('', '', '+1 555 010 0101', {_: 'textWithEntities', text: 'Met in Rome', entities: []});
  });

  it('sends no note left empty, nor one hidden with its number', async() => {
    resolvePhone.mockResolvedValue(stranger);
    mocks.telInputField.type(PHONE);
    await waitForCheck();
    add();
    expect(importContact).toHaveBeenLastCalledWith('', '', PHONE, undefined);

    mocks.noteInputField.text = 'Met in Rome';
    mocks.telInputField.type('+1 555 010 0101');
    add();
    expect(noteShown()).toBe(false);
    expect(importContact).toHaveBeenLastCalledWith('', '', '+1 555 010 0101', undefined);
  });
});
