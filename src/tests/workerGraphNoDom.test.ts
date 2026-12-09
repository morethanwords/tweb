// @vitest-environment node
// * the MTProto worker has no `document`: what it imports must not touch the DOM as it is evaluated
import {describe, expect, it} from 'vitest';

// * the shared test setup stubs a document; a worker has none
vi.stubGlobal('document', undefined);
vi.stubGlobal('window', undefined);

describe('worker-side modules in a non-DOM environment', () => {
  it('has no document', () => {
    expect(typeof document).toBe('undefined');
  });

  it('evaluates the state defaults the worker takes its keys from', async() => {
    const {STATE_INIT} = await import('@config/state');
    expect(Object.keys(STATE_INIT).length).toBeGreaterThan(0);
  });

  // * the whole worker's graph is transformed for it: a run of every test at once takes it far past the default time
  it('evaluates the managers manager', async() => {
    await import('@appManagers/appManagersManager');
  }, 60e3);
});
