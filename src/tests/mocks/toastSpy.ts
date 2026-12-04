// * the toasts a test reads: `toastNew` is a spy, the rest of the module the real one. Imported before anything that
// * imports the toasts
export const toastNew = vi.fn();

vi.mock('@components/toast', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/toast')>(),
  toastNew
}));
