// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import {JSX} from 'solid-js';

const mocks = vi.hoisted(() => ({
  managers: {
    apiManager: {getConfig: async() => ({message_length_max: 4096})},
    appBusinessManager: {createBusinessChatLink: vi.fn(), editBusinessChatLink: vi.fn()}
  },
  links: [] as object[],
  popup: vi.fn(),
  setEditable: vi.fn(),
  message: {value: 'Hello', entities: [] as object[]}
}));

vi.mock('@components/confirmationPopup', () => ({default: mocks.popup}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [{managers: mocks.managers, middlewareHelper: {get: () => () => true}, payload: {links: Promise.resolve(mocks.links)}}]
}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({usePromiseCollector: () => ({collect: () => {}})}));
vi.mock('@components/mediaHeader', () => {
  const Pass = (props: {children?: JSX.Element}) => <div>{props.children}</div>;
  return {default: Object.assign(Pass, {Sticker: Pass, Title: Pass, Subtitle: Pass})};
});
vi.mock('@components/section', () => ({default: (props: {children?: JSX.Element}) => <div>{props.children}</div>}));
vi.mock('@components/rowTsx', () => {
  const Row = (props: {children: JSX.Element, clickable: () => void}) => <button onClick={() => props.clickable()}>{props.children}</button>;
  return {default: Object.assign(Row, {Icon: () => <i />, Title: (props: {children: JSX.Element}) => <b>{props.children}</b>})};
});
vi.mock('@components/usernameRow', () => ({
  default: (props: {contextMenu: {buttons: {text: string, onClick: () => void}[]}}) => (
    <button onClick={() => props.contextMenu.buttons.find((button) => button.text === 'Edit')!.onClick()} />
  )
}));
vi.mock('@components/popups/shareUrl', () => ({default: vi.fn()}));
vi.mock('@components/inputField', () => ({default: class {
  setValueSilently() {}
}}));
vi.mock('@components/chat/inputEditor/plainField', () => ({default: () => ({
  destroy() {},
  setEditable: mocks.setEditable,
  getRichValue: () => mocks.message
})}));
vi.mock('@lib/richTextProcessor/wrapRichText', () => ({default: () => document.createDocumentFragment()}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getUser: (): undefined => undefined}}));
vi.mock('@lib/rootScope', () => ({default: {myId: (1 as UserId).toPeerId(false)}}));
vi.mock('@stores/appState', () => ({useAppConfig: () => ({})}));
vi.mock('@lib/langPack', () => ({i18n: (key: string) => document.createTextNode(key)}));

import BusinessChatLinksTab from '@components/sidebarLeft/tabs/businessChatLinks';

const LINK = {_: 'businessChatLink', link: 'https://t.me/m/1', message: 'Hi', views: 0};
let dispose: () => void;

/** Opens the window with the text of the last link listed, or of a new one: what it is opened with */
async function openMessage(links: readonly object[]) {
  mocks.links = [...links];
  mocks.message = {value: 'Hello', entities: []};
  mocks.popup.mockReset().mockReturnValue(new Promise(() => {}));
  const root = document.createElement('div');
  document.body.append(root); // * Solid takes clicks at the document
  dispose = render(() => <BusinessChatLinksTab />, root);
  await vi.waitFor(() => expect(root.querySelectorAll('button')).toHaveLength(1 + links.length));
  root.querySelectorAll('button')[links.length].click();
  await vi.waitFor(() => expect(mocks.popup).toHaveBeenCalled());
  return mocks.popup.mock.calls[0][0];
}

afterEach(() => {
  dispose();
  document.body.replaceChildren();
});

test.each([
  ['a new link', 'createBusinessChatLink', []],
  ['a link being edited', 'editBusinessChatLink', [LINK]]
] as const)('the window with the text of %s stays open until it is saved', async(_name, method, links) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const save: () => Promise<boolean> = (await openMessage(links)).button.callback;
  const request = mocks.managers.appBusinessManager[method];
  request.mockRejectedValueOnce(new Error('NETWORK'));
  expect(save).toBeTypeOf('function');
  mocks.setEditable.mockClear();
  expect(await save()).toBe(false);
  expect(mocks.setEditable.mock.calls).toEqual([[false], [true]]);
  request.mockResolvedValueOnce(LINK);
  expect(await save()).toBe(true);
  expect(mocks.setEditable).toHaveBeenLastCalledWith(false);
  expect(request).toHaveBeenCalledTimes(2);
});

describe('the window with a link\'s text, closed past its buttons', () => {
  const asked = () => mocks.popup.mock.calls.slice(1).map(([{descriptionLangKey}]) => descriptionLangKey);

  test('asks before what was typed is lost, and only then', async() => {
    const {isConfirmationNeededOnClose} = await openMessage([LINK]);
    expect(isConfirmationNeededOnClose()).toBe(false);

    mocks.message = {value: 'Hello', entities: [{_: 'messageEntityBold', offset: 0, length: 5}]};
    expect(isConfirmationNeededOnClose()).toBeInstanceOf(Promise);
    expect(asked()).toEqual(['BusinessLinkDiscardChangesMessage']);

    mocks.message = {value: 'Hello', entities: []};
    expect(isConfirmationNeededOnClose()).toBe(false);
  });

  test('asks nothing once it is saved or given up with Cancel, but does after a refusal', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const {isConfirmationNeededOnClose, button} = await openMessage([]);
    mocks.message = {value: 'Hello there', entities: []};
    mocks.managers.appBusinessManager.createBusinessChatLink.mockRejectedValueOnce(new Error('NETWORK')).mockResolvedValueOnce(LINK);
    await button.callback();
    expect(isConfirmationNeededOnClose()).toBeInstanceOf(Promise);
    await button.callback();
    expect(isConfirmationNeededOnClose()).toBe(false);
    dispose();

    const cancelled = await openMessage([]);
    mocks.message = {value: 'Hello there', entities: []};
    cancelled.cancelButton.callback();
    expect(cancelled.isConfirmationNeededOnClose()).toBe(false);
  });
});
