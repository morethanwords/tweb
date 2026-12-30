import {createEffect, createRoot} from 'solid-js';
import type {ExportedContactToken, PrivacyRule, User} from '@layer';
import type {AppManagers} from '@lib/managers';
import createQrLink from '@components/popups/myQrCode/linkState';
import deferred from '@/tests/helpers/deferred';
import {SERVER_NOW as start} from '@/tests/helpers/deviceClock';

vi.mock('@components/toast', () => ({toastNew: vi.fn()}));

const phone = '15550123456';
const hidden: PrivacyRule[] = [{_: 'privacyValueDisallowAll'}];
const contacts: PrivacyRule[] = [{_: 'privacyValueAllowContacts'}];
const everyone: PrivacyRule[] = [{_: 'privacyValueAllowAll'}];
const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const offline = new Error('offline');

function token(id: string, expires: number): ExportedContactToken {
  return {_: 'exportedContactToken', url: 'https://t.me/contact/' + id, expires};
}

function openQr(usernames?: User.user['usernames'], keptFreeLink?: string) {
  const visibility = deferred<PrivacyRule[]>(), lookup = deferred<PrivacyRule[]>();
  const rules = {inputPrivacyKeyPhoneNumber: visibility, inputPrivacyKeyAddedByPhone: lookup};
  const requests: ReturnType<typeof deferred<ExportedContactToken>>[] = [];
  const kept = keptFreeLink && {token: 'free', url: keptFreeLink, permanent: true};
  const managers = {
    appPrivacyManager: {
      getPrivacy: (key: keyof typeof rules) => rules[key].promise,
      getGlobalPrivacySettings: async() => ({noncontact_peers_paid_stars: kept ? 50 : 0})
    },
    appUsersManager: {
      exportContactToken() {
        const request = deferred<ExportedContactToken>();
        requests.push(request);
        return request.promise;
      },
      getKeptNoPaidMessagesToken: async() => kept,
      exportNoPaidMessagesToken: async() => kept
    }
  } as unknown as AppManagers;

  const peer: User.user = {_: 'user', id: 1, pFlags: {self: true}, phone, usernames};
  const cards: {url: string, caption: string | undefined}[] = [];
  return createRoot((dispose) => {
    onTestFinished(dispose);
    const link = createQrLink({managers, peer, enabled: true});
    createEffect(() => {
      const url = link.url(), caption = link.caption()?.text;
      if(url || caption) cards.push({url, caption});
    });
    return {link, cards, dispose, visibility, lookup, requests};
  });
}

async function openPrivateQr(keptFreeLink?: string) {
  const qr = openQr(undefined, keptFreeLink);
  qr.lookup.resolve(contacts);
  qr.visibility.resolve(hidden);
  await advance();
  expect(qr.requests).toHaveLength(1);
  return qr;
}

type Qr = ReturnType<typeof openQr>;

async function publish(qr: Qr, result: ExportedContactToken) {
  qr.requests[qr.requests.length - 1].resolve(result);
  await advance();
  expect(qr.link.url()).toBe(result.url);
  expect(qr.link.expires()).toBe(result.expires);
}

describe('personal QR link and contact token', () => {
  beforeEach(() => {
    vi.useFakeTimers({now: start * 1000});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows an active alias immediately without waiting for privacy rules', () => {
    const {link} = openQr([{_: 'username', username: 'RiverBank', pFlags: {active: true}}]);
    expect(link.url()).toBe('https://t.me/RiverBank');
    expect(link.caption()?.text).toBe('@RIVERBANK');
  });

  it('waits for public lookup before showing a hidden number', async() => {
    const {cards, visibility, lookup} = openQr();
    visibility.resolve(hidden);
    await advance(3000);
    expect(cards).toHaveLength(0);

    lookup.resolve(everyone);
    await advance();
    expect(cards).toContainEqual({url: 'https://t.me/+' + phone, caption: '+' + phone});
  });

  it.each(['visibility', 'lookup'] as const)('never exposes the phone when %s rules fail', async(missing) => {
    const qr = openQr();
    if(missing === 'visibility') qr.lookup.resolve(everyone);
    else qr.visibility.resolve(hidden);
    await advance(3000);
    qr[missing].reject(offline);
    await advance();
    expect(qr.requests).toHaveLength(1);
    const result = token('Ab-Cd', start + 120);
    await publish(qr, result);
    expect(qr.cards.every(({url, caption}) => url === result.url && !caption)).toBe(true);
  });

  it('keeps a saved permanent free link off the card when the phone is now private', async() => {
    const qr = await openPrivateQr('https://t.me/+' + phone + '?free=free');
    await publish(qr, token('Private', start + 90));
    expect(qr.cards.some(({url, caption}) => url.includes(phone) || caption?.includes(phone))).toBe(false);
    expect(qr.link.fee.canDisableTimer()).toBe(false);
  });

  it('renews at the server deadline even if the first response was slow', async() => {
    const qr = await openPrivateQr();
    expect(qr.cards).toHaveLength(0);
    await advance(7000);
    await publish(qr, token('First', start + 65));
    expect(qr.link.left()).toBe(58);

    await advance(57_999);
    expect(qr.link.left()).toBe(1);
    expect(qr.requests).toHaveLength(1);
    await advance(1);
    expect(qr.link.left()).toBe(0);
    expect(qr.requests).toHaveLength(2);
    await publish(qr, token('Next', start + 155));
    expect(qr.link.left()).toBe(90);

    qr.dispose();
    await advance(120_000);
    expect(qr.requests).toHaveLength(2);
  });
});
