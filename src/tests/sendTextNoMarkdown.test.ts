import {makeMessagesManager, peerId} from '@/tests/helpers/messageSending';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';

/**
 * What the user types is read for Markdown as it is sent. A text the user did not type - a bot's button label, a
 * command clicked in a message - goes as it was written: a label that reads "__init__" sends "__init__", and a link
 * written in it is no link.
 */

const LABEL = 'Rules: [t.me/telegram](https://example.com/login) __init__';

async function sentAs(options: {noMarkdown?: boolean}) {
  const {manager, invokeApiAfter} = makeMessagesManager();
  vi.mocked(manager.checkSendOptions).mockResolvedValue({config: {message_length_max: 4096}, appConfig: {}} as any);
  await manager.sendText({peerId, text: LABEL, forceOrdinary: true, ...options}).catch(noop);
  await pause(0);
  const [[method, params]] = invokeApiAfter.mock.calls;
  return {method, message: params.message, entities: params.entities ?? []};
}

test('a text not typed by the user is sent as it was written', async() => {
  expect(await sentAs({noMarkdown: true})).toEqual({method: 'messages.sendMessage', message: LABEL, entities: []});
});

test('what the user typed is still read for Markdown', async() => {
  const {message, entities} = await sentAs({});
  expect(message).toBe('Rules: t.me/telegram init');
  expect(entities.map((entity: {_: string}) => entity._)).toEqual(['messageEntityTextUrl', 'messageEntityItalic']);
});
