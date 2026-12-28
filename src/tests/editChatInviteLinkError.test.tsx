// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import {SERVER_NOW, setDeviceClock} from '@/tests/helpers/deviceClock';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({
  collected: undefined as Promise<void> | undefined,
  toastNew: vi.fn(),
  showDatePickerPopup: vi.fn(),
  tab: undefined as any,
  serverTimeOffset: 0,
  // * what the tab listens to of the worker's: a change of the clock offset among it
  listeners: {} as Record<string, (...args: any[]) => void>
}));

vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({collect: (promise: Promise<void>) => mocks.collected = promise})
}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [mocks.tab]
}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/popups/datePicker', () => ({default: mocks.showDatePickerPopup}));
vi.mock('@components/popups/makePaid', async() => {
  const {default: InputField} = await import('@components/inputField');
  return {InputStarsField: () => new InputField({})};
});
vi.mock('@components/popups/payment', () => ({
  InputRightNumber: class {
    public input = document.createElement('input');
    public get value() {return this.input.value;}
    public set value(v: string) {this.input.value = v;}
  }
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));
vi.mock('@lib/rootScope', () => ({default: {
  managers: {apiManager: {getServerTimeOffset: async() => mocks.serverTimeOffset}},
  addEventListener: vi.fn((name: string, listener: (...args: any[]) => void) => mocks.listeners[name] = listener),
  removeEventListener: vi.fn()
}}));
vi.mock('@helpers/date', async(importOriginal) => {
  const {textSpan} = await import('@/tests/helpers/domMocks');
  return {
    ...await importOriginal<typeof import('@helpers/date')>(),
    formatFullSentTime: (timestamp: number) => textSpan('' + timestamp)
  };
});
vi.mock('@lib/langPack', async() => {
  const {mockI18nElement, textSpan} = await import('@/tests/helpers/domMocks');
  return {
    default: {format: (key: string) => key},
    i18n: textSpan,
    _i18n: mockI18nElement,
    join: (elements: any[]) => elements
  };
});

let EditChatInviteLink: typeof import('@components/sidebarRight/tabs/editChatInviteLink')['default'];
// * the tab's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  mocks.serverTimeOffset = -HOUR;
  stubBrowserGlobals();
  EditChatInviteLink = (await import('@components/sidebarRight/tabs/editChatInviteLink')).default;
  // * the tab's copy of the clock offset is asked for as the tab's graph loads: its answer is in by the next task
  await pause(0);
}, 60_000);

let dispose: VoidFunction | undefined;
let exportChatInvite: ReturnType<typeof vi.fn>;
let editExportedChatInvite: ReturnType<typeof vi.fn>;

const unmount = () => {
  dispose?.();
  dispose = undefined;
  mocks.tab?.middlewareHelper.destroy();
  document.body.replaceChildren();
};

const mount = async({invite, isBroadcast = false, chat = {}}: {invite?: any, isBroadcast?: boolean, chat?: any} = {}) => {
  unmount();
  exportChatInvite = vi.fn();
  editExportedChatInvite = vi.fn().mockResolvedValue({_: 'messages.exportedChatInvite', invite});
  mocks.tab = {
    payload: {chatId: 100 as ChatId, invite},
    managers: {
      appChatsManager: {
        isBroadcast: async() => isBroadcast,
        getChat: async() => ({_: 'channel', pFlags: {}, ...chat})
      },
      apiManager: {getAppConfig: async() => ({})},
      appChatInvitesManager: {exportChatInvite, editExportedChatInvite}
    },
    content: document.createElement('div'),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    eventListener: {addEventListener: vi.fn(), dispatchEvent: vi.fn()},
    close: vi.fn()
  };
  document.body.append(mocks.tab.content);
  dispose = render(() => <EditChatInviteLink />, mocks.tab.content);
  await mocks.collected;
};

beforeEach(() => {
  setDeviceClock(SERVER_NOW - mocks.serverTimeOffset);
});

afterEach(() => {
  unmount();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const confirmButton = () => mocks.tab.content.querySelector('.btn-corner') as HTMLButtonElement;

test('a link the server refuses brings the button back and says so', async() => {
  await mount();
  exportChatInvite.mockRejectedValue({type: 'USAGE_LIMIT_INVALID'});
  simulateClickEvent(confirmButton());
  expect(confirmButton().disabled).toBe(true);

  await vi.waitFor(() => expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'}));
  expect(confirmButton().disabled).toBe(false);
  expect(confirmButton().querySelector('.preloader')).toBeNull();
  expect(mocks.tab.close).not.toHaveBeenCalled();
  expect(mocks.tab.eventListener.dispatchEvent).not.toHaveBeenCalled();
});

test('a link the server takes closes the screen with it', async() => {
  await mount();
  const invite = {_: 'chatInviteExported', link: 'https://t.me/+x'};
  exportChatInvite.mockResolvedValue(invite);
  simulateClickEvent(confirmButton());

  await vi.waitFor(() => expect(mocks.tab.close).toHaveBeenCalled());
  expect(mocks.tab.eventListener.dispatchEvent).toHaveBeenCalledWith('finish', invite);
  expect(mocks.toastNew).not.toHaveBeenCalled();
});

test('a save its session left is not shown as an error', async() => {
  await mount();
  exportChatInvite.mockRejectedValue({type: 'MIDDLEWARE'});
  simulateClickEvent(confirmButton());

  await vi.waitFor(() => expect(confirmButton().disabled).toBe(false));
  expect(mocks.toastNew).not.toHaveBeenCalled();
  expect(mocks.tab.close).not.toHaveBeenCalled();
});

test('a paid link with no price is not made: it would let everyone in for free', async() => {
  await mount({isBroadcast: true});
  const toggles = (mocks.tab.content as HTMLElement).querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  toggles[0].checked = true;
  toggles[0].dispatchEvent(new Event('change'));
  const price = () => Array.from((mocks.tab.content as HTMLElement).querySelectorAll<HTMLElement>('.input-field-input'))
  .find((input) => input.textContent === '500')!;
  const input = price();
  input.textContent = '0';
  simulateClickEvent(confirmButton());
  await pause(0);
  expect(exportChatInvite).not.toHaveBeenCalled();
  expect(input.getAttribute('aria-invalid')).toBe('true');

  input.textContent = '250';
  exportChatInvite.mockResolvedValue({_: 'chatInviteExported'});
  simulateClickEvent(confirmButton());
  await vi.waitFor(() => expect(exportChatInvite).toHaveBeenCalled());
  expect(exportChatInvite.mock.calls[0][0].stars).toBe(250);
});

describe('an edit of a link that asks an admin to approve each join', () => {
  const invite = {
    _: 'chatInviteExported',
    pFlags: {request_needed: true},
    link: 'https://t.me/+approved',
    title: 'vetted',
    admin_id: 1,
    date: 0
  };

  test.each([
    ['a group\'s', false],
    ['a channel\'s', true]
  ])('keeps the approval of %s link', async(_, isBroadcast) => {
    await mount({invite, isBroadcast});
    simulateClickEvent(confirmButton());

    await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
    expect(editExportedChatInvite.mock.calls[0][0]).toMatchObject({link: invite.link, requestNeeded: true, usageLimit: 0});
  });

  test('leaves a group\'s link without approval as it was', async() => {
    await mount({invite: {...invite, pFlags: {}}});
    simulateClickEvent(confirmButton());

    await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
    expect(editExportedChatInvite.mock.calls[0][0].requestNeeded).toBeFalsy();
  });
});

describe('a new link of a group', () => {
  // A group has no paid links: the approval is the only switch
  const approveSwitch = () => {
    const switches = mocks.tab.content.querySelectorAll('input[type="checkbox"]');
    expect(switches).toHaveLength(1);
    return switches[0] as HTMLInputElement;
  };

  test('can ask an admin to approve each join', async() => {
    await mount();
    exportChatInvite.mockResolvedValue({_: 'chatInviteExported', link: 'https://t.me/+x'});
    expect(approveSwitch().disabled).toBe(false);
    approveSwitch().click();
    simulateClickEvent(confirmButton());

    await vi.waitFor(() => expect(exportChatInvite).toHaveBeenCalled());
    expect(exportChatInvite.mock.calls[0][0]).toMatchObject({requestNeeded: true, usageLimit: 0});
  });

  test.each([
    ['cannot in a public group anybody can write to', {}, true],
    ['can in a public group that approves everybody', {join_request: true}, false],
    ['can in a public group one has to join to write', {join_to_send: true}, false]
  ])('%s', async(_, pFlags, locked) => {
    await mount({chat: {username: 'public', pFlags}});
    expect(approveSwitch().disabled).toBe(locked);
    expect(mocks.tab.content.textContent.includes('InviteLink.AdminApproval.PublicGroup')).toBe(locked);
  });
});

test('of a link with a subscription only the name can be edited', async() => {
  const invite = {
    _: 'chatInviteExported',
    link: 'https://t.me/+x',
    title: 'Club',
    pFlags: {},
    subscription_pricing: {_: 'starsSubscriptionPricing', period: 2592000, amount: 500}
  };
  await mount({isBroadcast: true, invite});
  const ranges = [...mocks.tab.content.querySelectorAll('input[type="range"]')] as HTMLElement[];
  expect(ranges).toHaveLength(2);
  expect(ranges.every((range) => range.closest('.hide'))).toBe(true);

  simulateClickEvent(confirmButton());
  await vi.waitFor(() => expect(mocks.tab.close).toHaveBeenCalled());
  expect(editExportedChatInvite).toHaveBeenCalledExactlyOnceWith({chatId: 100, link: invite.link, title: 'Club'});
});

test('saving an invite link that was not touched keeps its whole usage limit', async() => {
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({font: '', measureText: () => ({width: 10})} as any);
  const invite = {_: 'chatInviteExported', link: 'https://t.me/+x', usage_limit: 10, usage: 7};
  await mount({invite});

  simulateClickEvent(confirmButton());

  await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
  expect(editExportedChatInvite.mock.calls[0][0]).toMatchObject({link: invite.link, usageLimit: invite.usage_limit});
});

describe('a number of uses typed in', () => {
  const invite = {_: 'chatInviteExported', pFlags: {}, link: 'https://t.me/+x', usage_limit: 50};
  const title = () => Array.from((mocks.tab.content as HTMLElement).querySelectorAll<HTMLElement>('.row'))
  .find((row) => row.textContent.includes('EditInvitation.NumberOfUsers'))!.querySelector<HTMLElement>('.row-title-right')!;
  const type = (value: string) => {
    const field = title().querySelector('input')!;
    field.value = value;
    field.dispatchEvent(new Event('input', {bubbles: true}));
    return field;
  };
  const savedLimit = async() => {
    simulateClickEvent(confirmButton());
    await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
    return editExportedChatInvite.mock.calls[0][0].usageLimit;
  };

  beforeEach(async() => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({font: '', measureText: () => ({width: 10})} as any);
    await mount({invite});
  });

  test.each([
    ['20000', 20000],
    ['۱۲', 12],
    ['1000000', 99999]
  ])('%s is saved as %d', async(typed, usageLimit) => {
    type(typed);
    expect(await savedLimit()).toBe(usageLimit);
  });

  test.each(['', '0'])('and erased or a zero is saved as no limit: "%s"', async(typed) => {
    type(typed);
    expect(await savedLimit()).toBe(0);
  });

  test('and erased is shown as no limit once the field is left', () => {
    type('').dispatchEvent(new FocusEvent('focusout', {bubbles: true}));
    expect(title().textContent).toBe('EditInvitation.Unlimited');
    expect(title().querySelector('input')).toBeNull();
  });

  test('and erased leaves the field empty for another number, pressed again or not', async() => {
    const field = type('');
    field.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
    expect(title().contains(field)).toBe(true);
    expect(field.value).toBe('');

    type('7');
    type('70');
    expect(title().contains(field)).toBe(true);
    expect(await savedLimit()).toBe(70);
  });
});

describe('the expiry, by the server\'s clock', () => {
  const expiry = () => mocks.tab.content.querySelector('input[type="range"]') as HTMLInputElement;
  const expiryRow = () => {
    const range = expiry().closest('.range-steps-selector');
    return Array.from((mocks.tab.content as HTMLElement).querySelectorAll<HTMLElement>('.row'))
    .find((row) => row.textContent.includes('EditInvitation.ExpiryDate') && !row.contains(range))!;
  };
  const expiryTitle = () => expiryRow().querySelector('.row-title-right')!.textContent;

  beforeEach(() => mount());

  test('an edited link keeps the one the server\'s clock has not reached', async() => {
    await mount({invite: {_: 'chatInviteExported', pFlags: {}, link: 'https://t.me/+x', date: SERVER_NOW - HOUR, expire_date: SERVER_NOW + HOUR / 2}});
    simulateClickEvent(confirmButton());
    await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
    // * left out, it stays as the server has it
    expect(editExportedChatInvite.mock.calls[0][0].expireDate).toBeUndefined();
  });

  test('an expired link is shown so, and stays expired as its name is edited', async() => {
    await mount({invite: {_: 'chatInviteExported', pFlags: {}, link: 'https://t.me/+x', date: SERVER_NOW - 2 * HOUR, expire_date: SERVER_NOW - HOUR}});
    expect(expiryTitle()).toBe('' + (SERVER_NOW - HOUR));
    expect(expiry().getAttribute('aria-valuetext')).toBe('ExportedInvitation.Status.Expired');
    simulateClickEvent(confirmButton());
    await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
    expect(editExportedChatInvite.mock.calls[0][0].expireDate).toBeUndefined();
  });

  test('an expired link opens again for good once "Never" is chosen', async() => {
    await mount({invite: {_: 'chatInviteExported', pFlags: {}, link: 'https://t.me/+x', date: SERVER_NOW - 2 * HOUR, expire_date: SERVER_NOW - HOUR}});
    expiry().value = expiry().max;
    expiry().dispatchEvent(new Event('input'));
    simulateClickEvent(confirmButton());
    await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
    expect(editExportedChatInvite.mock.calls[0][0].expireDate).toBe(0);
  });

  test('an expired link opens again for the period chosen', async() => {
    await mount({invite: {_: 'chatInviteExported', pFlags: {}, link: 'https://t.me/+x', date: SERVER_NOW - 2 * HOUR, expire_date: SERVER_NOW - HOUR}});
    expiry().value = '1';
    expiry().dispatchEvent(new Event('input'));
    simulateClickEvent(confirmButton());
    await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
    expect(editExportedChatInvite.mock.calls[0][0].expireDate).toBe(SERVER_NOW + 24 * HOUR);
  });

  const chooseAnHour = () => {
    expiry().value = '0';
    expiry().dispatchEvent(new Event('input'));
  };
  const save = async() => {
    exportChatInvite.mockResolvedValue({_: 'chatInviteExported'});
    simulateClickEvent(confirmButton());
    await vi.waitFor(() => expect(exportChatInvite).toHaveBeenCalled());
    return exportChatInvite.mock.calls[0][0].expireDate as number;
  };

  test('"in an hour" is an hour by the server\'s clock, shown as the date that is saved', async() => {
    chooseAnHour();
    expect(expiryTitle()).toBe('' + (SERVER_NOW + HOUR));
    expect(await save()).toBe(SERVER_NOW + HOUR);
  });

  const chooseAnHourLongAgo = () => {
    chooseAnHour();
    setDeviceClock(SERVER_NOW - mocks.serverTimeOffset + 2 * HOUR);
  };

  test('a period chosen so long ago that it is over is from now again', async() => {
    chooseAnHourLongAgo();
    expect(await save()).toBe(SERVER_NOW + 3 * HOUR);
  });

  test('a period chosen so long ago that it is over is shown from now again when the server refuses the link', async() => {
    chooseAnHourLongAgo();
    exportChatInvite.mockRejectedValue({type: 'USAGE_LIMIT_INVALID'});
    simulateClickEvent(confirmButton());
    await vi.waitFor(() => expect(mocks.toastNew).toHaveBeenCalled());
    expect(expiryTitle()).toBe('' + (SERVER_NOW + 3 * HOUR));
  });

  test('a period chosen so long ago that it is over is from now again in the date picker too, and shown so', async() => {
    chooseAnHourLongAgo();
    expiryRow().click();
    expect(mocks.showDatePickerPopup.mock.calls[0][0].initDate.getTime() / 1000).toBe(SERVER_NOW + 3 * HOUR);
    expect(expiryTitle()).toBe('' + (SERVER_NOW + 3 * HOUR));
  });

  test('a period in its last minute, confirmed unchanged in the date picker, keeps its second', async() => {
    setDeviceClock(SERVER_NOW + 45 - mocks.serverTimeOffset);
    chooseAnHour();
    setDeviceClock(SERVER_NOW + HOUR + 20 - mocks.serverTimeOffset);
    expiryRow().click();
    const {initDate, onPick} = mocks.showDatePickerPopup.mock.lastCall![0];
    onPick(initDate.getTime() / 1000 - initDate.getSeconds());
    expect(await save()).toBe(SERVER_NOW + HOUR + 45);
  });

  test('the one shown is saved though the clock is set right in between', async() => {
    chooseAnHour();
    const shown = expiryTitle();
    mocks.listeners['server_time_offset']?.(mocks.serverTimeOffset + 600);
    expect('' + await save()).toBe(shown);
    mocks.listeners['server_time_offset']?.(mocks.serverTimeOffset);
  });
});
