import {createSignal} from 'solid-js';
import {readStoredChoice, readStoredJSON, storeChoice} from '@helpers/storedChoice';

export type StoryCheckedFilter = 'all' | 'unchecked' | 'checked';

export type CheckedStories = ReturnType<typeof createCheckedStories>;

export function createCheckedStories(storageKey: string) {
  const filterStorageKey = storageKey + '-filter';

  function read(): string[] {
    const stored = readStoredJSON(storageKey);
    return Array.isArray(stored) ? stored.filter((id) => typeof(id) === 'string') : [];
  }

  const [checkedIds, setCheckedIds] = createSignal(new Set(read()));
  const [filter, setFilterSignal] = createSignal(readStoredChoice<StoryCheckedFilter>(filterStorageKey, ['all', 'unchecked', 'checked'], 'all'));

  function write(ids: Set<string>) {
    setCheckedIds(ids);

    try {
      localStorage.setItem(storageKey, JSON.stringify([...ids]));
    } catch{}
  }

  const isChecked = (id: string) => checkedIds().has(id);

  return {
    isChecked,
    count: () => checkedIds().size,
    setChecked(id: string, checked: boolean) {
      const ids = new Set(checkedIds());
      checked ? ids.add(id) : ids.delete(id);
      write(ids);
    },
    clear: () => write(new Set()),
    filter,
    setFilter(value: StoryCheckedFilter) {
      setFilterSignal(value);
      storeChoice(filterStorageKey, value);
    },
    matchesFilter(id: string) {
      const value = filter();
      return value === 'all' || isChecked(id) === (value === 'checked');
    }
  };
}
