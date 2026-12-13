/** Widget staging and News need the same ancestor classes as a chat for bubble styles to apply. */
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
