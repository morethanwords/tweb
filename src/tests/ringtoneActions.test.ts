import {getRingtoneDocument} from '@components/ringtoneActions';

vi.mock('@components/toast', () => ({toastNew: vi.fn()}));

const message = (pFlags: Record<string, true> = {}, media: Record<string, any> = {}): any => ({
  _: 'message',
  mid: 1,
  pFlags,
  media: {_: 'messageMediaDocument', pFlags: {}, document: {_: 'document', id: '7', type: 'voice'}, ...media}
});

describe('a message\'s sound for notifications', () => {
  test('is its voice message or track, once the server has it', () => {
    expect(getRingtoneDocument(message())?.id).toBe('7');
    expect(getRingtoneDocument(message({}, {document: {_: 'document', id: '8', type: 'audio'}}))?.id).toBe('8');
  });

  test('is none for a send on its way or failed: its file is not the server\'s yet', () => {
    expect(getRingtoneDocument(message({is_outgoing: true}))).toBeUndefined();
  });

  test('is none for media that destroys itself, may not be copied, or is no sound', () => {
    expect(getRingtoneDocument(message({}, {ttl_seconds: 10}))).toBeUndefined();
    expect(getRingtoneDocument(message({noforwards: true}))).toBeUndefined();
    expect(getRingtoneDocument(message(), true)).toBeUndefined();
    expect(getRingtoneDocument(message({}, {document: {_: 'document', id: '9', type: 'video'}}))).toBeUndefined();
  });
});
