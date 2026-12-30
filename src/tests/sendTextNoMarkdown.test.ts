import {makeMessagesManager, peerId} from '@/tests/helpers/messageSending';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';

const LABEL = 'Rules: [t.me/telegram](https://example.com/login) __init__';

async function sentAs(options: {noMarkdown?: boolean}, text = LABEL) {
  const {manager, invokeApiAfter} = makeMessagesManager();
  vi.mocked(manager.checkSendOptions).mockResolvedValue({config: {message_length_max: 4096}, appConfig: {}} as any);
  await manager.sendText({peerId, text, forceOrdinary: true, ...options}).catch(noop);
  await pause(0);
  const [[method, params]] = invokeApiAfter.mock.calls;
  return {method, message: params.message, entities: params.entities ?? []};
}

test.each(['handlers[event](payload)', 'users[id](user.name)', 'handlers[event](payload)[idx](user.name)', 'См. [документацию](docs/guide.md)'])('sends %s literally', async(text) => {
  expect(await sentAs({}, text)).toEqual({method: 'messages.sendMessage', message: text, entities: []});
});

test('a text not typed by the user is sent as it was written', async() => {
  expect(await sentAs({noMarkdown: true})).toEqual({method: 'messages.sendMessage', message: LABEL, entities: []});
});

test('what the user typed is still read for Markdown', async() => {
  const {message, entities} = await sentAs({});
  expect(message).toBe('Rules: t.me/telegram init');
  expect(entities.map((entity: {_: string}) => entity._)).toEqual(['messageEntityTextUrl', 'messageEntityItalic']);
});
