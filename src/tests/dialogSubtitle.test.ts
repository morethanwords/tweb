// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {mobileEnv} from '@/tests/mocks/userAgent';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  wrapMessageForReply: vi.fn()
}));

vi.mock('@components/wrappers/messageForReply', () => ({
  default: mocks.wrapMessageForReply
}));

vi.mock('@components/icon', () => ({
  default: (icon: string) => {
    const element = document.createElement('span');
    element.dataset.icon = icon;
    return element;
  }
}));

vi.mock('@lib/langPack', () => ({
  i18n: (key: string) => document.createTextNode(key)
}));

vi.mock('@lib/rootScope', () => ({default: {myId: 99}}));
vi.mock('@lib/getProxiedManagers', () => ({}));
vi.mock('@lib/apiManagerProxy', () => ({default: {
  getUser: (id: UserId) => id === 3 ? {first_name: 'Anna', last_name: 'Smith', pFlags: {}} : undefined,
  getChat: (id: ChatId) => id === 3 ? {_: 'channel', title: 'Local News', pFlags: {}} : undefined
}}));

import type {PeerTitleOptions} from '@components/peerTitle';
import {getMiddleware} from '@helpers/middleware';
import renderDialogSubtitleParts from '@components/wrappers/dialogSubtitle';
import getPeerTitleText from '@components/wrappers/getPeerTitleText';

async function renderPeerTitle({peerId, fromName, onlyFirstName}: PeerTitleOptions) {
  const title = document.createElement('span');
  title.textContent = fromName ?? await getPeerTitleText({peerId: peerId!, onlyFirstName});
  return title;
}

describe('renderDialogSubtitleParts', () => {
  beforeEach(() => {
    mobileEnv.isMobile = false;
    vi.clearAllMocks();
    mocks.wrapMessageForReply.mockImplementation(async({message}) => {
      const fragment = document.createDocumentFragment();
      fragment.append(
        message._ === 'messageService' ?
          'service preview' :
          message.message
      );
      return fragment;
    });
  });

  it('uses the shared message renderer for service messages', async() => {
    const message = {
      _: 'messageService',
      pFlags: {},
      peerId: (-1) as PeerId,
      fromId: (-1) as PeerId,
      mid: 1,
      date: 1,
      action: {_: 'messageActionChatCreate'}
    } as any;

    const parts = await renderDialogSubtitleParts({
      peerId: message.peerId,
      isSaved: false,
      lastMessage: message,
      middleware: (value) => value,
      textColor: 'secondary-text-color'
    });

    expect(mocks.wrapMessageForReply).toHaveBeenCalledWith(
      expect.objectContaining({message})
    );
    expect(parts.map((part) => part.textContent).join(''))
    .toBe('service preview');
  });

  it('shows the caption of the found message, not the album\'s', async() => {
    const lastMessage = {_: 'message', pFlags: {}, peerId: 5, fromId: 5, mid: 8, date: 1, grouped_id: '1', message: 'found word'} as any;
    await renderDialogSubtitleParts({
      peerId: 5 as PeerId,
      isSaved: false,
      lastMessage,
      highlightWord: 'found',
      middleware: (value) => value,
      textColor: 'secondary-text-color'
    });
    expect(mocks.wrapMessageForReply).toHaveBeenCalledWith(expect.objectContaining({usingMids: [8], highlightWord: 'found'}));
  });

  it('hands the message renderer the lifetime of what the parts hold', async() => {
    const wrapMiddleware = getMiddleware().get();
    const message = {
      _: 'message',
      pFlags: {},
      peerId: (1) as PeerId,
      fromId: (1) as PeerId,
      mid: 1,
      date: 1,
      message: 'body'
    } as any;

    // A subtitle discarded before insertion never leaves the document, so its custom emoji renderer needs the caller's lifetime.
    await renderDialogSubtitleParts({
      peerId: message.peerId,
      isSaved: false,
      lastMessage: message,
      middleware: (value) => value,
      wrapMiddleware,
      textColor: 'secondary-text-color'
    });

    expect(mocks.wrapMessageForReply).toHaveBeenCalledWith(
      expect.objectContaining({message, middleware: wrapMiddleware})
    );
  });

  it('keeps the standard Draft prefix and renders draft text once', async() => {
    const draftMessage = {
      _: 'draftMessage',
      pFlags: {},
      date: 1,
      message: 'draft body'
    } as any;

    const parts = await renderDialogSubtitleParts({
      peerId: (-1) as PeerId,
      isSaved: false,
      draftMessage,
      middleware: (value) => value,
      textColor: 'secondary-text-color'
    });

    expect(mocks.wrapMessageForReply).toHaveBeenCalledWith(
      expect.objectContaining({message: draftMessage})
    );
    expect(parts[0].querySelector('.danger')?.textContent)
    .toBe('Draft: ');
    expect(parts.map((part) => part.textContent).join(''))
    .toBe('Draft: draft body');
  });

  it.each([false, true])('marks a reply-only draft in the chat list (mobile: %s)', async(mobile) => {
    mobileEnv.isMobile = mobile;
    const parts = await renderDialogSubtitleParts({
      peerId: 2 as PeerId,
      isSaved: false,
      draftMessage: {
        _: 'draftMessage',
        pFlags: {},
        date: 1,
        message: '',
        reply_to: {_: 'inputReplyToMessage', reply_to_msg_id: 42}
      },
      middleware: (value) => value,
      textColor: 'secondary-text-color'
    });

    const label = parts[0].querySelector('.danger');
    expect(label?.textContent).toBe('Draft');
    expect(label?.firstElementChild).toBeNull();
  });

  it('prepends an aggregate peer through the shared subtitle renderer', async() => {
    const peerTitleRenderer = vi.fn(async() => {
      const title = document.createElement('span');
      title.textContent = 'Child chat';
      return title;
    });
    const message = {
      _: 'messageService',
      pFlags: {},
      peerId: (-1) as PeerId,
      fromId: (-1) as PeerId,
      mid: 1,
      date: 1,
      action: {_: 'messageActionChatCreate'}
    } as any;

    const parts = await renderDialogSubtitleParts({
      peerId: message.peerId,
      isSaved: false,
      lastMessage: message,
      prependPeerId: (-2) as PeerId,
      middleware: (value) => value,
      peerTitleRenderer,
      textColor: 'secondary-text-color'
    });

    expect(peerTitleRenderer).toHaveBeenCalledWith({
      peerId: (-2) as PeerId,
      dialog: true
    });
    expect(parts[1].querySelector<HTMLElement>('[data-icon]')?.dataset.icon)
    .toBe('next');
    expect(parts.map((part) => part.textContent).join(''))
    .toBe('Child chatservice preview');
  });

  it('opens with the sender, points at the chat, then the message', async() => {
    const peerTitleRenderer = vi.fn(async({peerId}: PeerTitleOptions) => {
      const title = document.createElement('span');
      title.textContent = peerId === (-2 as PeerId) ? 'Child chat' : 'Sender';
      return title;
    });
    const message = {
      _: 'message',
      pFlags: {},
      peerId: (-1) as PeerId,
      fromId: (-3) as PeerId,
      fwdFromId: (-4) as PeerId,
      mid: 1,
      date: 1,
      message: 'body'
    } as any;

    const parts = await renderDialogSubtitleParts({
      peerId: message.peerId,
      isSaved: false,
      lastMessage: message,
      prependPeerId: (-2) as PeerId,
      middleware: (value) => value,
      peerTitleRenderer,
      textColor: 'secondary-text-color'
    });

    expect(parts.map((part) => part.textContent))
    .toEqual(['Sender', '', 'Child chat: ', '', 'body']);
    expect(parts[1].querySelector<HTMLElement>('[data-icon]')?.dataset.icon)
    .toBe('next');
    expect(parts.map((part) => part.dir)).toEqual(['auto', 'auto', 'auto', 'auto', 'ltr']);
    expect(parts.map((part) => part.classList.contains(
      'dialog-subtitle-span-last'
    ))).toEqual([false, false, false, false, true]);
  });

  it('names the topic after the sender, as Android in the search of all chats', async() => {
    const peerTitleRenderer = vi.fn(async({threadId}: PeerTitleOptions) => {
      const title = document.createElement('span');
      title.textContent = threadId ? 'Food' : 'Sender';
      return title;
    });
    const parts = await renderDialogSubtitleParts({
      peerId: (-1) as PeerId,
      isSaved: false,
      lastMessage: {_: 'message', pFlags: {}, peerId: (-1) as PeerId, fromId: 1 as PeerId, message: 'body'} as any,
      prependThreadId: 7,
      middleware: (value) => value,
      peerTitleRenderer,
      textColor: 'secondary-text-color'
    });
    expect(parts.map((part) => part.textContent).join('')).toMatch(/^SenderFood: .*body$/);
    expect(peerTitleRenderer).toHaveBeenCalledWith({peerId: (-1) as PeerId, threadId: 7, dialog: false});
  });

  it.each([
    {imported: undefined, isSaved: false, noForwardIcon: false, show: true},
    {imported: true, isSaved: false, noForwardIcon: false, show: false},
    {imported: undefined, isSaved: true, noForwardIcon: false, show: false},
    {imported: undefined, isSaved: false, noForwardIcon: true, show: false}
  ] as const)('shows a forward without a profile link only where expected %o', async({imported, isSaved, noForwardIcon, show}) => {
    const parts = await renderDialogSubtitleParts({
      peerId: 2 as PeerId,
      isSaved,
      noForwardIcon,
      lastMessage: {
        _: 'message',
        id: 1,
        peer_id: {_: 'peerUser', user_id: 2},
        pFlags: {},
        date: 2,
        message: 'body',
        fwdFromId: 0,
        fwd_from: {_: 'messageFwdHeader', pFlags: {imported}, from_name: 'Alice', date: 1}
      },
      middleware: (value) => value,
      textColor: 'secondary-text-color'
    });

    expect(!!parts[0].querySelector('[data-icon="forward_filled"]')).toBe(show);
  });

  const anna = {_: 'peerUser', user_id: 3} as const;
  const news = {_: 'peerChannel', channel_id: 3} as const;
  const me = {_: 'peerUser', user_id: 99} as const;
  it.each([
    ['a person', {from_id: anna}, 3, 'Anna: '],
    ['a channel', {from_id: news}, -3, 'Local News: '],
    ['a hidden account', {from_name: 'Hidden Name'}, 0, 'Hidden Name: '],
    ['oneself', {from_id: me}, 99, ''],
    ['a person, found by the search', {from_id: anna}, 3, '', true]
  ] as const)('the Saved Messages row names whose message was forwarded there: %s', async(_, from, fromId, prefix, isSearch?: boolean) => {
    const parts = await renderDialogSubtitleParts({
      peerId: 99,
      isSaved: false,
      isSearch,
      lastMessage: {
        _: 'message', id: 2, peer_id: me, peerId: 99, pFlags: {out: true}, date: 2, message: 'body', fromId,
        fwdFromId: 'from_id' in from ? fromId : 0,
        fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: 1, ...from}
      },
      middleware: (value) => value,
      peerTitleRenderer: renderPeerTitle,
      textColor: 'secondary-text-color'
    });

    expect(parts.map((part) => part.textContent)).toEqual([prefix, 'body']);
    expect(!!parts[0].querySelector('[data-icon="forward_filled"]')).toBe(!prefix);
  });

  it('keeps the full channel title and colon when a channel writes in a group', async() => {
    const message = {
      _: 'message',
      pFlags: {},
      peerId: (-1) as PeerId,
      fromId: (-3) as PeerId,
      mid: 1,
      date: 1,
      message: 'body'
    } as any;

    const parts = await renderDialogSubtitleParts({
      peerId: message.peerId,
      isSaved: false,
      lastMessage: message,
      middleware: (value) => value,
      peerTitleRenderer: renderPeerTitle,
      textColor: 'secondary-text-color'
    });

    expect(parts.map((part) => part.textContent))
    .toEqual(['Local News: ', 'body']);
  });

  it('names the business bot that wrote in a private chat', async() => {
    const peerTitleRenderer = vi.fn(async() => {
      const title = document.createElement('span');
      title.textContent = 'Bot';
      return title;
    });
    const message = {
      _: 'message',
      pFlags: {out: true},
      peerId: (2) as PeerId,
      fromId: (1) as PeerId,
      via_business_bot_id: 3,
      mid: 1,
      date: 1,
      message: 'body'
    } as any;

    const parts = await renderDialogSubtitleParts({
      peerId: message.peerId,
      isSaved: false,
      lastMessage: message,
      middleware: (value) => value,
      peerTitleRenderer,
      textColor: 'secondary-text-color'
    });

    expect(peerTitleRenderer).toHaveBeenCalledWith({
      peerId: (3) as PeerId,
      onlyFirstName: true
    });
    expect(parts.map((part) => part.textContent))
    .toEqual(['Bot: ', 'body']);
  });

  it('tells the direction of a message after its sender, for the row to cut it by its own end', async() => {
    const title = document.createElement('span');
    title.textContent = 'Sender';
    const parts = await renderDialogSubtitleParts({
      peerId: (-1) as PeerId,
      isSaved: false,
      lastMessage: {
        _: 'message', pFlags: {}, peerId: -1, fromId: 3, mid: 1, date: 1, message: 'تم تأجيل الاجتماع إلى يوم الخميس المقبل'
      } as any,
      middleware: (value) => value,
      peerTitleRenderer: async() => title,
      textColor: 'secondary-text-color'
    });

    expect(parts.map((part) => part.dir)).toEqual(['auto', 'rtl']);
  });

  it('lets a private message without a sender prefix set the direction of the row', async() => {
    const peerTitleRenderer = vi.fn();
    const message = {
      _: 'message',
      pFlags: {out: true},
      peerId: (2) as PeerId,
      fromId: (1) as PeerId,
      mid: 1,
      date: 1,
      message: 'تم تأجيل الاجتماع إلى يوم الخميس المقبل'
    } as any;

    const parts = await renderDialogSubtitleParts({
      peerId: message.peerId,
      isSaved: false,
      lastMessage: message,
      middleware: (value) => value,
      peerTitleRenderer,
      textColor: 'secondary-text-color'
    });

    expect(peerTitleRenderer).not.toHaveBeenCalled();
    expect(parts.map((part) => part.textContent)).toEqual([message.message]);
    expect(parts[0].hasAttribute('dir')).toBe(false);
  });
});
