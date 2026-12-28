// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatSelectionUi';

const mocks = vi.hoisted(() => ({header: undefined as {count: number} | undefined}));

vi.mock('@components/popups/deleteMessages', () => ({default: vi.fn()}));
vi.mock('@components/popups/deleteDialog', () => ({leaveChat: vi.fn()}));
vi.mock('@components/popups/leaveAsCreator', () => ({default: vi.fn()}));
vi.mock('@components/showPinLimitReached', () => ({default: vi.fn()}));
vi.mock('@components/dialogsPinnedReorder', () => ({
  DRAG_SLACK: 5,
  PINNED_DIALOG_CLASS_NAME: 'is-pinned',
  REORDERABLE_LIST_CLASS_NAME: 'is-reorderable'
}));
vi.mock('@components/buttonMenuToggle', () => ({default: () => document.createElement('button')}));
vi.mock('@components/buttonIconTsx', () => ({ButtonIconTsx: () => document.createElement('button')}));
vi.mock('@components/dialogsSelectionHeader', () => ({
  default: (props: {count: number}) => {
    mocks.header = props;
    return document.createElement('div');
  }
}));
vi.mock('@components/singleTransition', () => ({default: vi.fn()}));
vi.mock('@components/chat/controlPlate', () => ({default: () => document.createElement('div')}));
vi.mock('@helpers/dom/clickEvent', () => ({attachClickEvent: vi.fn()}));
vi.mock('@helpers/contextMenuController', () => ({default: {closeIfOpenedFrom: vi.fn()}}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => false}}));

import '@helpers/peerIdPolyfill';
import rootScope from '@lib/rootScope';
import DialogsSelection from '@components/dialogsSelection';

const STAYING = (30 as UserId).toPeerId(false);
const GONE = (31 as UserId).toPeerId(false);

const drop = (dialog: object) => rootScope.dispatchEventSingle('dialog_drop', dialog as any);

describe('a chat deleted on another device while it is selected', () => {
  let selection: DialogsSelection;

  beforeEach(() => {
    const container = document.createElement('div');
    const header = document.createElement('div');
    const list = document.createElement('ul');
    container.append(header, list);
    document.body.append(container);
    for(const peerId of [STAYING, GONE]) {
      const row = document.createElement('li');
      row.classList.add('chatlist-chat');
      row.dataset.peerId = '' + peerId;
      list.append(row);
    }

    selection = new DialogsSelection({
      managers: {} as any,
      getHeader: () => header,
      getFilterId: () => 0,
      getSortedList: () => ({list, getSortedItems: () => []}),
      getDialogKey: (element) => +element.dataset.peerId!,
      listContainer: container,
      isListNarrow: () => false
    });
    (Array.from(list.children) as HTMLElement[]).forEach((row) => selection.toggleByElement(row));
    expect(mocks.header!.count).toBe(2);
  });

  afterEach(() => {
    selection.cleanup();
    document.body.replaceChildren();
  });

  test('leaves the selection, which goes on with the others', () => {
    drop({_: 'dialog', peerId: GONE});
    expect(mocks.header!.count).toBe(1);
    expect(selection.isSelecting).toBe(true);
  });

  test('ends the selection if it was the only one left', () => {
    drop({_: 'dialog', peerId: GONE});
    drop({_: 'dialog', peerId: STAYING});
    expect(selection.isSelecting).toBe(false);
  });

  test('stays selected when only a topic of it is deleted', () => {
    drop({_: 'forumTopic', id: 5, peerId: GONE});
    expect(mocks.header!.count).toBe(2);
  });
});
