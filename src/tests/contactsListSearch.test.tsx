// @vitest-environment ./src/tests/domEnv.ts
import {createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import {makeContactUser, makeContactsAnswer, makeUserSavingManager} from '@/tests/helpers/contactsManager';
import ContactsList from '@components/sidebarLeft/contactsList';

vi.mock('@lib/rootScope', () => ({default: new EventTarget()}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getUser: () => ({first_name: 'Anna'})}}));
vi.mock('@stores/peers', () => ({usePeers: () => ({})}));
vi.mock('@hooks/useElementSize', () => ({default: () => ({width: 350, height: 560})}));
vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => false}}));
vi.mock('@components/wrappers/getUserStatusString', () => ({default: () => ''}));
vi.mock('@components/lottieAnimation', () => ({default: () => null}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {appDialogsManager: {addDialogNew() {
    const listEl = document.createElement('li');
    const lastMessageSpan = document.createElement('span');
    listEl.append('Anna', lastMessageSpan);
    return {dom: {listEl, lastMessageSpan}, destroy() {}};
  }}}
}));

it('reports no matches only for a completed contact search', async() => {
  installLocalStrings();
  const {manager, invokeApi} = makeUserSavingManager();
  invokeApi.mockResolvedValue(makeContactsAnswer([10], [makeContactUser(10, 'Anna')]));
  const host = document.createElement('div');
  document.body.append(host);
  const [query, setQuery] = createSignal('Ann');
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
  const status = () => host.querySelector('[role=status]');
  try {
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
  } finally {
    dispose();
    host.remove();
  }
});
