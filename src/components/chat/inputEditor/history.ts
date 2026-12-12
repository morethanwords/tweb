import type {Node as ProseMirrorNode} from '@tiptap/pm/model';
import {
  AllSelection,
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type Command,
  type Transaction
} from '@tiptap/pm/state';
import {closeHistory} from '@tiptap/pm/history';
import {CellSelection, TableMap} from '@tiptap/pm/tables';
import type {EditorView} from '@tiptap/pm/view';
import {UndoRedo} from '@tiptap/extensions';
import {IS_APPLE} from '@environment/userAgent';
import exceptKeys from '@helpers/object/exceptKeys';

type TableSelectionSnapshot = {
  anchorCell: ProseMirrorNode,
  anchorColumn: number,
  anchorRow: number,
  headCell: ProseMirrorNode,
  headColumn: number,
  headRow: number,
  tablePos: number,
  tableSize: number
};

// Keep ordinary keyboard input granular like the native chat composer. IME
// composition and commands that dispatch one transaction remain atomic.
export const CHAT_INPUT_HISTORY_NEW_GROUP_DELAY = 1;

let stepCount = 0;

/**
 * A step of Undo whose changes may come at any time and anywhere (`ChatInputEditor.beginHistoryStep`): those given it
 * join it, and whatever else changes the field after them starts a step of its own, however soon after them it comes.
 */
export type ChatInputHistoryStep = {readonly id: string};

const HISTORY_STEP_META = 'chatInputHistoryStep';

export function createHistoryStep(): ChatInputHistoryStep {
  return {id: 'step-' + ++stepCount};
}

export function joinHistoryStep(transaction: Transaction, step: ChatInputHistoryStep) {
  transaction.setMeta(HISTORY_STEP_META, step);
}

function historyStepPlugin() {
  let view: EditorView;
  let open: ChatInputHistoryStep;
  return new Plugin({
    key: new PluginKey(HISTORY_STEP_META),
    view: (editorView) => {
      view = editorView;
      return {};
    },
    filterTransaction: (transaction, state) => {
      const step: ChatInputHistoryStep = transaction.getMeta(HISTORY_STEP_META);
      if(step) {
        // ProseMirror history uses the composition id to keep an Undo step together across separate edits and delays.
        transaction.setMeta('composition', step.id);
        open = step;
      } else if(
        open &&
        // An appended transaction runs against a state the view has yet to adopt and belongs to the originating step.
        state === view?.state &&
        transaction.docChanged &&
        transaction.getMeta('addToHistory') !== false
      ) {
        closeHistory(transaction);
        open = undefined;
      }

      return true;
    }
  });
}

export const ChatUndoRedo = UndoRedo.extend({
  addKeyboardShortcuts() {
    const shortcuts = this.parent?.() ?? {};
    // a Mac redoes on Cmd+Shift+Z, and Cmd+Y is the browser's history there; elsewhere Ctrl+Y is redo
    return IS_APPLE ? exceptKeys(shortcuts, ['Mod-y']) : shortcuts;
  },
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), historyStepPlugin()];
  }
}).configure({newGroupDelay: CHAT_INPUT_HISTORY_NEW_GROUP_DELAY});

function captureTableSelection(selection: CellSelection): TableSelectionSnapshot {
  const table = selection.$anchorCell.node(-1);
  const tableStart = selection.$anchorCell.start(-1);
  const map = TableMap.get(table);
  const anchor = map.findCell(selection.$anchorCell.pos - tableStart);
  const head = map.findCell(selection.$headCell.pos - tableStart);
  return {
    anchorCell: selection.$anchorCell.nodeAfter!,
    anchorColumn: anchor.left,
    anchorRow: anchor.top,
    headCell: selection.$headCell.nodeAfter!,
    headColumn: head.left,
    headRow: head.top,
    tablePos: tableStart - 1,
    tableSize: table.nodeSize
  };
}

function findCellPosition(
  table: ProseMirrorNode,
  map: TableMap,
  cell: ProseMirrorNode
) {
  const positions = [...new Set(map.map)];
  const identical = positions.filter((position) => table.nodeAt(position) === cell);
  return identical.length === 1 ? identical[0] : undefined;
}

function restoreTableSelection(
  transaction: Transaction,
  snapshot: TableSelectionSnapshot
) {
  const tablePos = transaction.mapping.map(snapshot.tablePos, 1);
  const tableEnd = transaction.mapping.map(snapshot.tablePos + snapshot.tableSize, -1);
  if(tableEnd <= tablePos) return;
  const table = transaction.doc.nodeAt(tablePos);
  if(!table || table.type.spec.tableRole !== 'table') return;

  const map = TableMap.get(table);
  const tableStart = tablePos + 1;
  // Equal content does not identify a cell: Undo may change the selected text
  // to/from a value present elsewhere. Follow identity or preserve grid position.
  const cellPosition = (cell: ProseMirrorNode, row: number, column: number) => (
    findCellPosition(table, map, cell) ?? map.map[
      Math.min(row, map.height - 1) * map.width + Math.min(column, map.width - 1)
    ]
  );
  return CellSelection.create(
    transaction.doc,
    tableStart + cellPosition(snapshot.anchorCell, snapshot.anchorRow, snapshot.anchorColumn),
    tableStart + cellPosition(snapshot.headCell, snapshot.headRow, snapshot.headColumn)
  );
}

export default function runHistoryCommandPreservingSelection(
  view: Pick<EditorView, 'dispatch' | 'focus' | 'state'>,
  command: Command
) {
  const currentSelection = view.state.selection;
  const tableSelection = currentSelection instanceof CellSelection ?
    captureTableSelection(currentSelection) :
    undefined;
  let transaction: Transaction | undefined;
  const handled = command(
    view.state,
    (nextTransaction) => transaction = nextTransaction,
    view as EditorView
  );
  if(!handled || !transaction) return false;

  let selection = transaction.selection;
  if(currentSelection instanceof AllSelection) {
    selection = new AllSelection(transaction.doc);
  } else if(currentSelection instanceof TextSelection && !currentSelection.empty) {
    // Keep new block boundaries outside the range, including the quote's
    // closing boundary when Redo wraps the selected text again.
    const from = transaction.mapping.map(currentSelection.from, 1);
    const to = transaction.mapping.map(currentSelection.to, -1);
    selection = TextSelection.between(
      transaction.doc.resolve(currentSelection.anchor > currentSelection.head ? to : from),
      transaction.doc.resolve(currentSelection.anchor > currentSelection.head ? from : to)
    );
  } else if(currentSelection instanceof NodeSelection) {
    const mapped = transaction.mapping.mapResult(currentSelection.from, 1);
    const node = mapped.deleted ? undefined : transaction.doc.nodeAt(mapped.pos);
    selection = node?.type === currentSelection.node.type && NodeSelection.isSelectable(node) ?
      NodeSelection.create(transaction.doc, mapped.pos) :
      transaction.selection;
  }
  if(tableSelection && !(selection instanceof CellSelection)) {
    selection = restoreTableSelection(transaction, tableSelection) || selection;
  }
  transaction.setSelection(selection);
  view.dispatch(transaction);
  view.focus();
  return true;
}
