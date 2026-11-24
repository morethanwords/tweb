// * The session's storage (@lib/sessionStorage) kept in memory, as localStorage keeps it: JSON. Import it before the
// * code under test; `storage.values` is what is kept, and it survives `vi.resetModules()` - as the device's storage
// * outlives a worker.
// * plain values (vi.hoisted ones cannot be exported): the mock below reads them only once the code under test
// * imports what it stands for, by when they are made
const values: Record<string, any> = {};
const clone = (value: any) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
export const storage = {
  values,
  get: vi.fn(async(key: string) => clone(values[key])),
  set: vi.fn(async(obj: Record<string, any>) => {
    for(const key in obj) {
      values[key] = clone(obj[key]);
    }
  }),
  delete: vi.fn(async(key: string) => {
    delete values[key];
  }),
  deleteIfEqual: vi.fn(async(key: string, value: any) => {
    if(JSON.stringify(values[key]) === JSON.stringify(value)) delete values[key];
  })
};

export function clearStorage() {
  for(const key in values) delete values[key];
}

vi.mock('@lib/sessionStorage', () => ({default: storage}));
