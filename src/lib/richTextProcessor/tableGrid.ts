type TableGridCell = {colspan?: number, rowspan?: number};
type TableRowSpan = {start: number, end: number, endRow: number};

export function tableSpan(value?: number) {
  if(value === undefined) return {valid: true, value: 1};
  const valid = Number.isInteger(value) && value > 0 && value <= 0x7FFFFFFF;
  return {
    valid,
    value: valid ? value : 1
  };
}

function mergeRowSpans(spans: TableRowSpan[], started: TableRowSpan[]) {
  if(!spans.length || started[0].start >= spans[spans.length - 1].start) {
    for(const span of started) spans.push(span);
    return spans;
  }

  const merged: TableRowSpan[] = [];
  let index = 0;
  for(const span of spans) {
    while(index < started.length && started[index].start < span.start) {
      merged.push(started[index++]);
    }
    merged.push(span);
  }
  while(index < started.length) merged.push(started[index++]);
  return merged;
}

/** A row walks the cells reaching into it from above once, whatever their spans (the table is whatever its sender made it): rows × such cells at most. */
export default function measureTableGrid(
  rows: readonly {cells: readonly TableGridCell[]}[],
  maxColumns = Number.MAX_SAFE_INTEGER
) {
  let spans: TableRowSpan[] = [];
  let nextEndRow = Infinity;
  let columns = 0;
  let conflict = false;

  for(let rowIndex = 0; rowIndex < rows.length; ++rowIndex) {
    if(rowIndex >= nextEndRow) {
      spans = spans.filter((span) => span.endRow > rowIndex);
      nextEndRow = spans.reduce((min, span) => Math.min(min, span.endRow), Infinity);
    }

    const started: TableRowSpan[] = [];
    let spanIndex = 0;
    let column = 0;
    for(const cell of rows[rowIndex].cells) {
      for(; spanIndex < spans.length && spans[spanIndex].start <= column; ++spanIndex) {
        column = Math.max(column, spans[spanIndex].end);
      }

      const colspan = tableSpan(cell.colspan);
      const rowspan = tableSpan(cell.rowspan);
      if(!colspan.valid || !rowspan.valid) conflict = true;

      const end = Math.min(Number.MAX_SAFE_INTEGER, column + colspan.value);
      if(spanIndex < spans.length && spans[spanIndex].start < end) conflict = true;

      const endRow = Math.min(rows.length, rowIndex + rowspan.value);
      if(endRow > rowIndex + 1) {
        started.push({start: column, end, endRow});
        nextEndRow = Math.min(nextEndRow, endRow);
      }

      columns = Math.max(columns, Math.min(end, maxColumns));
      column = end;
    }

    if(started.length) spans = mergeRowSpans(spans, started);
  }

  return {columns, conflict};
}
