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
vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));
vi.mock('@lib/rootScope', () => ({default: {
  managers: {apiManager: {getServerTimeOffset: async() => mocks.serverTimeOffset}},
  addEventListener: vi.fn((name: string, listener: (...args: any[]) => void) => mocks.listeners[name] = listener),
  removeEventListener: vi.fn()
}}));
// * a date shown as the timestamp it is of
vi.mock('@helpers/date', async(importOriginal) => {
  const {textSpan} = await import('@/tests/helpers/domMocks');
  return {
    ...await importOriginal<typeof import('@helpers/date')>(),
    formatFullSentTime: (timestamp: number) => textSpan('' + timestamp)
  };
});
vi.mock('@lib/langPack', async() => ({
  default: {format: (key: string) => key},
  i18n: (await import('@/tests/helpers/domMocks')).textSpan,
  join: (elements: any[]) => elements
}));

let EditChatInviteLink: typeof import('@components/sidebarRight/tabs/editChatInviteLink')['default'];
// * the tab's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  // * the device's clock an hour ahead of the server's, as the worker found out
  mocks.serverTimeOffset = -HOUR;
  stubBrowserGlobals();
  EditChatInviteLink = (await import('@components/sidebarRight/tabs/editChatInviteLink')).default;
  // * the tab's copy of the clock offset is asked for as the tab's graph loads: its answer is in by the next task
  await pause(0);
}, 60_000);

let dispose: VoidFunction;
let exportChatInvite: ReturnType<typeof vi.fn>;
let editExportedChatInvite: ReturnType<typeof vi.fn>;

const unmount = () => {
  dispose?.();
  dispose = undefined;
  mocks.tab?.middlewareHelper.destroy();
  document.body.replaceChildren();
};

// * the screen of a new link of a group, or of the link given (`invite`) of a group or a channel
const mount = async({invite, isBroadcast = false}: {invite?: any, isBroadcast?: boolean} = {}) => {
  unmount();
  exportChatInvite = vi.fn();
  editExportedChatInvite = vi.fn().mockResolvedValue({_: 'messages.exportedChatInvite', invite});
  mocks.tab = {
    payload: {chatId: 100 as ChatId, invite},
    managers: {
      appChatsManager: {isBroadcast: async() => isBroadcast},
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

// * a link the server refused left the save button spinning for good, with no word of what happened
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

// * an account switch drops the answer of the session it left: nothing to say about it over the next account
test('a save its session left is not shown as an error', async() => {
  await mount();
  exportChatInvite.mockRejectedValue({type: 'MIDDLEWARE'});
  simulateClickEvent(confirmButton());

  await vi.waitFor(() => expect(confirmButton().disabled).toBe(false));
  expect(mocks.toastNew).not.toHaveBeenCalled();
  expect(mocks.tab.close).not.toHaveBeenCalled();
});

// * the switch for admin approval is drawn for a channel's links only, but a group's link can have approval from another
// * app: an edit of anything else about it must not open the group to everyone holding it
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

// * the screen showed what was left of the limit (10 - 7) and saved that as the whole limit
test('saving an invite link that was not touched keeps its whole usage limit', async() => {
  // * the number field measures its text
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({font: '', measureText: () => ({width: 10})} as any);
  const invite = {_: 'chatInviteExported', link: 'https://t.me/+x', usage_limit: 10, usage: 7};
  await mount({invite});

  simulateClickEvent(confirmButton());

  await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
  expect(editExportedChatInvite.mock.calls[0][0]).toMatchObject({link: invite.link, usageLimit: invite.usage_limit});
});

/*
 * Every date of the screen is the server's - the expiry it is opened with, the one it saves and the one it shows: an
 * edited link keeps the expiry the server's clock has not reached, and "in an hour" is an hour by the server's clock,
 * shown as the date that is saved, whatever this device's clock says (an hour ahead of the server's here).
 */
describe('the expiry, by the server\'s clock', () => {
  // * the expiry slider is the first range of the screen: 1 hour, 1 day, 1 week, never
  const expiry = () => mocks.tab.content.querySelector('input[type="range"]') as HTMLInputElement;
  /** the row of the expiry's date, which opens the date picker */
  const expiryRow = () => {
    const range = expiry().closest('.range-steps-selector');
    return Array.from((mocks.tab.content as HTMLElement).querySelectorAll<HTMLElement>('.row'))
    .find((row) => row.textContent.includes('EditInvitation.ExpiryDate') && !row.contains(range));
  };
  const expiryTitle = () => expiryRow().querySelector('.row-title-right').textContent;

  // * the screen of a new link, unless a test opens another
  beforeEach(() => mount());

  test('an edited link keeps the one the server\'s clock has not reached', async() => {
    await mount({invite: {_: 'chatInviteExported', pFlags: {}, link: 'https://t.me/+x', date: SERVER_NOW - HOUR, expire_date: SERVER_NOW + HOUR / 2}});
    simulateClickEvent(confirmButton());
    await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
    expect(editExportedChatInvite.mock.calls[0][0].expireDate).toBe(SERVER_NOW + HOUR / 2);
  });

  /** "in an hour", the first step */
  const chooseAnHour = () => {
    expiry().value = '0';
    expiry().dispatchEvent(new Event('input'));
  };
  /** the expiry the new link was saved with */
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

  /** "in an hour", chosen two hours ago */
  const chooseAnHourLongAgo = () => {
    chooseAnHour();
    setDeviceClock(SERVER_NOW - mocks.serverTimeOffset + 2 * HOUR);
  };

  test('a period chosen so long ago that it is over is from now again', async() => {
    chooseAnHourLongAgo();
    expect(await save()).toBe(SERVER_NOW + 3 * HOUR);
  });

  // * and shown so: the screen stays for another try
  test('a period chosen so long ago that it is over is shown from now again when the server refuses the link', async() => {
    chooseAnHourLongAgo();
    exportChatInvite.mockRejectedValue({type: 'USAGE_LIMIT_INVALID'});
    simulateClickEvent(confirmButton());
    await vi.waitFor(() => expect(mocks.toastNew).toHaveBeenCalled());
    expect(expiryTitle()).toBe('' + (SERVER_NOW + 3 * HOUR));
  });

  // * the picker opens on the expiry shown, and one confirmed as it is would be saved as a date of its own
  test('a period chosen so long ago that it is over is from now again in the date picker too, and shown so', async() => {
    chooseAnHourLongAgo();
    expiryRow().click();
    expect(mocks.showDatePickerPopup.mock.calls[0][0].initDate.getTime() / 1000).toBe(SERVER_NOW + 3 * HOUR);
    expect(expiryTitle()).toBe('' + (SERVER_NOW + 3 * HOUR));
  });

  // * the picker gives back the minute: confirmed as it opened, the expiry is not cut back to a moment already over
  test('a period in its last minute, confirmed unchanged in the date picker, keeps its second', async() => {
    setDeviceClock(SERVER_NOW + 45 - mocks.serverTimeOffset);
    chooseAnHour();
    setDeviceClock(SERVER_NOW + HOUR + 20 - mocks.serverTimeOffset);
    expiryRow().click();
    const {initDate, onPick} = mocks.showDatePickerPopup.mock.lastCall[0];
    onPick(initDate.getTime() / 1000 - initDate.getSeconds());
    expect(await save()).toBe(SERVER_NOW + HOUR + 45);
  });

  test('the one shown is saved though the clock is set right in between', async() => {
    chooseAnHour();
    const shown = expiryTitle();
    // * (a client with no copy of the clock offset hears nothing of it)
    mocks.listeners['server_time_offset']?.(mocks.serverTimeOffset + 600);
    expect('' + await save()).toBe(shown);
    mocks.listeners['server_time_offset']?.(mocks.serverTimeOffset);
  });
});
