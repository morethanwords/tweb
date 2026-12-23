// * AppStorage (@lib/storage) - among its stores the one the settings are in - kept in memory: `stored`, by key, and
// * available. Import it before the code under test; `stored` survives `vi.resetModules()`, as the database outlives a
// * worker
export const stored: Record<string, any> = {};

export function clearStored() {
  for(const key in stored) delete stored[key];
}

vi.mock('@lib/storage', () => ({
  default: class {
    async get(key: string) {
      return stored[key];
    }

    async set(values: Record<string, any>) {
      Object.assign(stored, values);
    }

    isAvailable() {
      return true;
    }
  }
}));
