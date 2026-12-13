/**
 * The chain a bubble stands in, in a chat — its bubbles column, a date group, a group — which the bubbles' styles are
 * under: for a bubble drawn outside the list (a widget's staged copy, News's posts). The column's class is the caller's
 */
export default function createBubblesScaffold(columnClassName: string) {
  const column = document.createElement('div');
  column.className = columnClassName;
  const dateGroup = document.createElement('div');
  dateGroup.className = 'bubbles-date-group';
  const group = document.createElement('div');
  group.className = 'bubbles-group';
  dateGroup.append(group);
  column.append(dateGroup);
  return {column, group};
}
