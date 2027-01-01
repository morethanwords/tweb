// @vitest-environment ./src/tests/domEnv.ts
import {createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import {makeContactUser, makeContactsAnswer, makeUserSavingManager} from '@/tests/helpers/contactsManager';
import ContactsList from '@components/sidebarLeft/contactsList';

const getUser = vi.hoisted(() => vi.fn());
vi.mock('@lib/rootScope', () => ({default: new EventTarget()}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getUser}}));
vi.mock('@stores/peers', () => ({usePeers: () => ({})}));
vi.mock('@hooks/useElementSize', () => ({default: () => ({width: 350, height: 560})}));
vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => false}}));
vi.mock('@components/wrappers/getUserStatusString', () => ({default: () => ''}));
vi.mock('@components/lottieAnimation', () => ({default: () => null}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {appDialogsManager: {addDialogNew({peerId}: {peerId: PeerId}) {
    const listEl = document.createElement('li');
    const lastMessageSpan = document.createElement('span');
    listEl.append(getUser(peerId).first_name, lastMessageSpan);
    return {dom: {listEl, lastMessageSpan}, destroy() {}};
  }}}
}));

function renderContacts(names: string[], initialQuery: string) {
  const {manager, invokeApi} = makeUserSavingManager();
  const users = names.map((name, i) => makeContactUser(10 + i, name));
  invokeApi.mockResolvedValue(makeContactsAnswer(users.map((user) => user.id), users));
  getUser.mockImplementation((id) => manager.getUser(id));
  const host = document.createElement('div');
  document.body.append(host);
  const [query, setQuery] = createSignal(initialQuery);
  const dispose = render(() => (
    <ContactsList
      managers={{appUsersManager: manager} as any}
      query={query()}
      sortMode="online"
      scrollable={host}
      indexContainer={host}
      selection={{applyToElement() {}} as any}
      ref={() => {}}
    />
  ), host);
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  return {host, setQuery};
}

it('reports no matches only for a completed contact search', async() => {
  installLocalStrings();
  const {host, setQuery} = renderContacts(['Anna'], 'Ann');
  const status = () => host.querySelector('[role=status]');
  expect(status()).toBeNull();
  await vi.waitFor(() => expect(host.textContent).toContain('Anna'));
  const list = host.querySelector('ul');
  setQuery('Annna');
  await vi.waitFor(() => expect(host.querySelector('li')).toBeNull());
  expect(host.textContent).toContain('No results');
  expect(status()).not.toBeNull();
  setQuery('Ann');
  expect(status()).toBeNull();
  await vi.waitFor(() => expect(host.textContent).toContain('Anna'));
  expect(host.querySelector('ul')).toBe(list);
});

it.each(['search', 'clear'])('shows the start of a long contact list after %s', async(action) => {
  const names = ['Alex', ...Array.from({length: 30}, (_, i) => 'Anna ' + i), 'Boris'];
  const {host, setQuery} = renderContacts(names, action === 'clear' ? 'Ann' : '');
  const firstRow = () => host.querySelector('li')?.textContent;
  const initialName = action === 'clear' ? 'Anna 0' : 'Alex';
  await vi.waitFor(() => expect(firstRow()).toBe(initialName));
  host.scrollTop = 12 * 56;
  host.dispatchEvent(new Event('scroll'));
  expect(firstRow()).not.toBe(initialName);

  setQuery(action === 'search' ? 'Ann' : '');
  await pause(0);
  expect(host.scrollTop).toBe(0);
  expect(firstRow()).toBe(action === 'search' ? 'Anna 0' : 'Alex');
});
