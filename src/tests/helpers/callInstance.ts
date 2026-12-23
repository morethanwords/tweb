import CallInstance from '@lib/calls/callInstance';

/**
 * A 1-on-1 call with user 123 that has its id and access hash, with spies for its managers' `discardCall` and for its
 * logger. It imports CallInstance: what the test mocks of its imports is mocked here too (`vi.mock` goes before every
 * import)
 */
export default function makeCallInstance(options: {isOutgoing: boolean, video?: boolean}) {
  const discardCall = vi.fn(async() => {});
  const instance = new CallInstance({
    isOutgoing: options.isOutgoing,
    interlocutorUserId: 123 as UserId,
    managers: {appCallsManager: {discardCall, sendSignalingData: vi.fn(async() => {})}} as any
  });
  const log = Object.assign(vi.fn(), {error: vi.fn(), warn: vi.fn()});
  (instance as any).log = log;
  instance.id = 'call';
  instance.call = {_: 'phoneCall', id: 'call', access_hash: '42', pFlags: options.video ? {video: true} : {}} as any;
  return {instance, discardCall, log};
}
