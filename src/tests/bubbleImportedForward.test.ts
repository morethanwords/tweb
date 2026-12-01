import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import {getMiddleware} from '@helpers/middleware';
import {ChatType} from '@components/chat/chatType';
import lang from '@/lang';
import '@helpers/peerIdPolyfill';
import type {Message, MessageFwdHeader} from '@layer';

/**
 * A message of an imported history (`messageFwdHeader.imported`) is made from a file the importer uploaded: its
 * author's name and its date are whatever the file says. Its forward header is a name alone, as a forward from an
 * account that hides itself has, so its time says it is imported (tdesktop: "imported" beside the time and "This
 * message was imported from another app" over the dates in its tooltip).
 */

let MessageRender: typeof import('@components/chat/messageRender').MessageRender;

beforeAll(async() => {
  await loadChatBubbles();
  MessageRender = (await import('@components/chat/messageRender')).MessageRender;
  (await import('@stores/appState')).setAppStateSilent('appConfig', {});
  await (await import('@lib/langPack')).default.getCacheLangPackAndApply();
}, LOAD_CHAT_BUBBLES_TIMEOUT);

const PEER_ID = 777 as PeerId;

function renderTime(pFlags: MessageFwdHeader.messageFwdHeader['pFlags']) {
  const message = {
    _: 'message',
    mid: 41,
    peerId: PEER_ID,
    fromId: PEER_ID,
    date: 1794680560,
    pFlags: {},
    message: 'hello',
    fwd_from: {_: 'messageFwdHeader', pFlags, from_name: 'Alice Carter', date: 1551778867}
  } as any as Message.message;

  return MessageRender.setTime({
    chat: {getPostAuthor: (): undefined => undefined, isAnyGroup: false} as any,
    chatType: ChatType.Chat,
    message,
    isOut: false,
    middleware: getMiddleware().get()
  });
}

test('an imported message says so beside its time and first in the time\'s tooltip', () => {
  const time = renderTime({imported: true});
  // * the time is in the bubble twice: the one that keeps its room, and the one shown over it
  const shown = time.querySelector('.time-inner');
  const marks = time.querySelectorAll('.time-imported');

  expect(marks).toHaveLength(2);
  expect(marks[0].parentElement).toBe(time);
  expect(marks[1].parentElement).toBe(shown);
  marks.forEach((mark) => expect(mark.textContent).toBe(lang.ImportedMessage));
  expect(shown.getAttribute('title').split('\n')[0]).toBe(lang.ImportedInfo);
});

test('a forward from an account that hides itself says nothing of an import', () => {
  const time = renderTime({});

  expect(time.querySelector('.time-imported')).toBeNull();
  expect(time.querySelector('.time-inner').getAttribute('title')).not.toContain(lang.ImportedInfo);
});
