import '@helpers/peerIdPolyfill';
import {type DateData, fillTipDates, timeOnDay} from '@helpers/date';
import AppPromoManager from '@appManagers/appPromoManager';
import differenceInYears from '@helpers/date/differenceInYears';
import type {ContactsContactBirthdays} from '@layer';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';

vi.mock('@lib/langPack', () => ({default: {format: (key: string) => key}}));

beforeEach(() => {
  vi.stubEnv('TZ', 'America/New_York');
  vi.useFakeTimers({toFake: ['Date'], now: new Date(2025, 0, 1)});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test.each([
  ['2024-02-29T00:01', [28, 2], [29, 2], [1, 3]],
  ['2024-03-11T00:01', [10, 3], [11, 3], [12, 3]],
  ['2024-11-03T00:01', [2, 11], [3, 11], [4, 11]],
  ['2025-01-01T00:01', [31, 12], [1, 1], [2, 1]]
] as const)('birthday suggestions around %s distinguish yesterday, today and tomorrow', async(now, yesterday, today, tomorrow) => {
  vi.setSystemTime(Date.parse(now));
  const contacts = [tomorrow, yesterday, today].map(([day, month], index) => ({
    _: 'contactBirthday' as const,
    contact_id: index + 10,
    birthday: {_: 'birthday' as const, day, month, year: index === 2 ? 2000 : undefined}
  }));
  const result: ContactsContactBirthdays = {
    _: 'contacts.contactBirthdays',
    contacts,
    users: contacts.map(({contact_id}) => ({_: 'user', id: contact_id, pFlags: {contact: true}}))
  };
  const manager = new AppPromoManager();
  Object.assign(manager, {
    apiManager: makeApiManagerMethods(async() => result),
    appPeersManager: {saveApiPeers: vi.fn()},
    appUsersManager: {getUser: (id: UserId) => result.users.find((user) => user.id === id)},
    appProfileManager: {modifyCachedFullUser: vi.fn(), getCachedFullUser: vi.fn()},
    rootScope: {myId: 1}
  });
  const groups = await manager.getContactBirthdays();
  expect(groups.yesterday.map(({peerId}) => peerId)).toEqual([11]);
  expect(groups.today.map(({peerId}) => peerId)).toEqual([12]);
  expect(groups.tomorrow.map(({peerId}) => peerId)).toEqual([10]);
});

test('a leap-day birthday advances at the start of March in a common year and on February 29 in a leap year', () => {
  const born = new Date(2000, 1, 29);
  const age = (day: string) => differenceInYears(born, new Date(day));
  expect([age('2023-02-28T23:59'), age('2023-03-01T00:00')]).toEqual([22, 23]);
  expect([age('2024-02-28T23:59'), age('2024-02-29T00:00')]).toEqual([23, 24]);
});

test.each([
  ['10.03.2024', '2024-03-10'],
  ['03.11.2024', '2024-11-03']
])('search for %s spans its entire local day across a clock change', (query, day) => {
  const results: DateData[] = [];
  fillTipDates(query, results);
  expect(results).toMatchObject([{
    minDate: Date.parse(day + 'T00:00:00'),
    maxDate: Date.parse(day + 'T23:59:59.999')
  }]);
});

test.each([
  ['America/New_York', '2024-03-10', '-04:00'],
  ['Australia/Lord_Howe', '2024-04-07', '+10:30']
])('scheduling in %s keeps the selected wall time after the transition on %s', (zone, day, offset) => {
  vi.stubEnv('TZ', zone);
  const selected = timeOnDay(new Date(day + 'T00:00:00'), 3, 5);
  expect(selected.getTime()).toBe(Date.parse(day + 'T03:05:00' + offset));
});
