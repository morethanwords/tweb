// * The session's storage (@lib/sessionStorage) kept in memory, as localStorage keeps it: JSON. Import it before the
// * code under test; `storage.values` is what is kept, and it survives `vi.resetModules()` - as the device's storage
// * outlives a worker.
// * plain values (vi.hoisted ones cannot be exported): the mock below reads them only once the code under test
// * imports what it stands for, by when they are made
const values: Record<string, any> = {};
const clone = (value: any) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

// * the storage's reads and writes, each key kept in the record `recordOf` gives for it
export function keptAsJSON(recordOf: (key: string) => Record<string, any>) {
  return {
    get: async(key: string) => clone(recordOf(key)[key]),
    set: async(obj: Record<string, any>) => {
      for(const key in obj) {
        recordOf(key)[key] = clone(obj[key]);
      }
    },
    delete: async(key: string) => {
      delete recordOf(key)[key];
    }
  };
}

const kept = keptAsJSON(() => values);
export const storage = {
  values,
  get: vi.fn(kept.get),
  set: vi.fn(kept.set),
  delete: vi.fn(kept.delete),
  deleteIfEqual: vi.fn(async(key: string, value: any) => {
    if(JSON.stringify(values[key]) === JSON.stringify(value)) delete values[key];
  })
};

export function clearStorage() {
  for(const key in values) delete values[key];
}

vi.mock('@lib/sessionStorage', () => ({default: storage}));
