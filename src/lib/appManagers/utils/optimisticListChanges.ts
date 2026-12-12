import findAndSplice from '@helpers/array/findAndSplice';

type ListItem = {id: unknown};

export type OptimisticListChange<T extends ListItem> = {
  list: T[],
  before: T[],
  item: T,
  remove: boolean,
  limit: number,
  // * taken by the server, or nothing to ask it (a reorder by use): never taken out, only made again
  answered?: boolean
};

/** Changes the list at once, before the server answers (tdesktop changes it only once a change is taken): one the server does not take is taken out as if it had not been made */
export default class OptimisticListChanges<T extends ListItem> {
  private changes: OptimisticListChange<T>[] = [];

  public make(list: T[], item: T, remove: boolean, limit: number) {
    const change: OptimisticListChange<T> = {list, before: list.slice(), item, remove, limit};
    this.changes.push(change);
    return {change, limitReached: applyChange(list, change)};
  }

  public answer(change: OptimisticListChange<T>) {
    change.answered = true;
    this.forgetAnswered();
  }

  public revert(change: OptimisticListChange<T>, current: unknown) {
    const changes = this.changes;
    const index = changes.indexOf(change);
    changes.splice(index, 1);

    const {list} = change;
    const reverted = list === current;
    if(reverted) {
      const restored = change.before.slice();
      changes.slice(index).forEach((later) => {
        if(later.list === list) {
          later.before = restored.slice();
          applyChange(restored, later);
        }
      });

      list.splice(0, list.length, ...restored);
    }

    this.forgetAnswered();
    return reverted ? list : undefined;
  }

  // * only a change made after one still unanswered can be made again
  private forgetAnswered() {
    const changes = this.changes;
    while(changes[0]?.answered) {
      changes.shift();
    }
  }
}

function applyChange<T extends ListItem>(list: T[], {item, remove, limit}: OptimisticListChange<T>) {
  findAndSplice(list, (_item) => _item.id === item.id);
  if(remove) {
    return false;
  }

  list.unshift(item);
  return list.splice(limit, list.length - limit).length > 0;
}
