import type {DraftMessage} from '@layer';

export function draftMessage(overrides: Partial<DraftMessage.draftMessage> = {}): DraftMessage.draftMessage {
  return {
    _: 'draftMessage',
    pFlags: {},
    date: 1,
    message: '',
    ...overrides
  };
}
