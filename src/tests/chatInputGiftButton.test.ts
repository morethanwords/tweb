// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const NOON = new Date(2026, 5, 15, 12).getTime();

beforeEach(() => {vi.useFakeTimers({now: NOON});});
afterEach(() => {vi.useRealTimers();});

describe('the gift button of the field', () => {
  const shows = (userFull: object) => (ChatInput.prototype as any).shouldShowGiftButton({_: 'userFull', pFlags: {}, ...userFull});

  test('is there on the birthday, unless no gifts are taken', () => {
    expect(shows({})).toBe(false);
    expect(shows({birthday: {_: 'birthday', day: 15, month: 6}})).toBe(true);
    expect(shows({birthday: {_: 'birthday', day: 15, month: 7}})).toBe(false);
    expect(shows({birthday: {_: 'birthday', day: 15, month: 6}, disallowed_gifts: {pFlags: {
      disallow_unlimited_stargifts: true,
      disallow_limited_stargifts: true,
      disallow_unique_stargifts: true,
      disallow_premium_gifts: true
    }}})).toBe(false);
  });
});
