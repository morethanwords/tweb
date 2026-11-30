/*
 * The share box of a video chat's link (tdesktop's ShareInviteLinkBox): with a speaker link it
 * carries "Users with this link can speak", ticked at first; the copy button names the link it
 * copies, and the send takes the ticked one — the same one for every chat of the batch, even
 * when the box is unticked while the batch goes out.
 */
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {createRoot} from 'solid-js';

const mocks = vi.hoisted(() => ({
  showSharingPickerPopup: vi.fn(),
  footers: [] as any[],
  copyTextToClipboard: vi.fn(),
  toastNew: vi.fn(),
  sendText: vi.fn(),
  prepareStarsForPayment: vi.fn()
}));

vi.mock('@components/popups/pickUser', () => ({
  createCopyLinkFooter: (options: any) => {
    mocks.footers.push(options);
    return {footer: () => null as any, onChange: vi.fn()};
  },
  showSharingPickerPopup: mocks.showSharingPickerPopup
}));
vi.mock('@helpers/clipboard', () => ({copyTextToClipboard: mocks.copyTextToClipboard}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/chat/paidMessagesInterceptor', () => ({
  default: {prepareStarsForPayment: mocks.prepareStarsForPayment},
  PAYMENT_REJECTED: Symbol('rejected')
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
// * the row's own machinery (ripple, context menu) is not what is tested
vi.mock('@components/rowTsx', () => {
  const Row = (props: any) => <label class={props.class}>{props.children}</label>;
  Row.CheckboxField = (props: any) => props.children;
  Row.Title = (props: any) => <span>{props.children}</span>;
  return {default: Row};
});
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => 'Peer'}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({
  bindManagersToSession: () => ({appMessagesManager: {sendText: mocks.sendText}})
}));

import showGroupCallInviteLinkBox from '@components/call/inviteLinkBox';
import {LISTENER_LINK as LISTENER, SPEAKER_LINK as SPEAKER} from '@/tests/helpers/groupCallInviteLinks';


type PickerOptions = {onSelect: (chosen: {peerId: PeerId}[]) => Promise<void>};

function open(links: {listener: string, speaker?: string}) {
  let picker: PickerOptions;
  mocks.showSharingPickerPopup.mockImplementation((options: PickerOptions) => {
    picker = options;
    return {finalize: () => picker.onSelect(chosen)};
  });
  let chosen: {peerId: PeerId}[] = [];
  showGroupCallInviteLinkBox(links);
  const footer = mocks.footers[mocks.footers.length - 1];

  let dispose: () => void;
  const option: HTMLElement = footer.option ? createRoot((d) => {
    dispose = d;
    return footer.option();
  }) : undefined;
  // * a checkbox out of the document fires no change
  if(option) document.body.append(option);

  return {
    footer,
    option,
    checkbox: option?.querySelector<HTMLInputElement>('input[type="checkbox"]'),
    choose: (peerIds: PeerId[]) => chosen = peerIds.map((peerId) => ({peerId})),
    dispose: () => {
      option?.remove();
      dispose?.();
    }
  };
}

describe('showGroupCallInviteLinkBox', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.footers.length = 0;
    mocks.prepareStarsForPayment.mockResolvedValue(undefined);
  });

  it('offers no choice when there is only the listener link', () => {
    const box = open({listener: LISTENER});

    expect(box.option).toBeUndefined();
    expect(box.footer.copyLangKey).toBeUndefined();
    box.footer.copy();
    expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(LISTENER);
  });

  it('starts on the speaker link, ticked', () => {
    const box = open({listener: LISTENER, speaker: SPEAKER});

    expect(box.checkbox.checked).toBe(true);
    // * the language pack is not loaded here: the key stands for the text
    expect(box.option.textContent).toContain('VoiceChat.InviteLink.CanSpeak');
    expect(box.footer.copyLangKey()).toBe('VoiceChat.InviteLink.CopySpeakerLink');
    box.footer.copy();
    expect(mocks.copyTextToClipboard).toHaveBeenLastCalledWith(SPEAKER);
    box.dispose();
  });

  it('copies and sends the listener link once unticked', async() => {
    const box = open({listener: LISTENER, speaker: SPEAKER});
    box.checkbox.click();

    expect(box.checkbox.checked).toBe(false);
    expect(box.footer.copyLangKey()).toBe('VoiceChat.InviteLink.CopyListenerLink');
    box.footer.copy();
    expect(mocks.copyTextToClipboard).toHaveBeenLastCalledWith(LISTENER);

    box.choose([10 as PeerId]);
    box.footer.confirm();
    await vi.waitFor(() => expect(mocks.sendText).toHaveBeenCalledTimes(1));
    expect(mocks.sendText).toHaveBeenCalledWith(expect.objectContaining({peerId: 10, text: LISTENER}));
    box.dispose();
  });

  it('sends every chat of a batch the link ticked when Send was pressed', async() => {
    const box = open({listener: LISTENER, speaker: SPEAKER});
    box.choose([10 as PeerId, 11 as PeerId]);

    // * the box changes while the first chat's payment is asked about
    let release: () => void;
    mocks.prepareStarsForPayment.mockImplementationOnce(() => new Promise<void>((resolve) => release = resolve));
    box.footer.confirm();
    box.checkbox.click();
    release();

    await vi.waitFor(() => expect(mocks.sendText).toHaveBeenCalledTimes(2));
    expect(mocks.sendText.mock.calls.map(([options]) => options.text)).toEqual([SPEAKER, SPEAKER]);
    box.dispose();
  });
});
