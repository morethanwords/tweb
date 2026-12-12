import {describe, expect, it} from 'vitest';

describe('a textContent write and the live collections (sandbox/capture.ts)', () => {
  it('counts the tree as changed after its steps, where widget code ran among them', async() => {
    const globals = globalThis as any;
    globals.__host ??= (): undefined => undefined;
    globals.__hostBinary ??= (): null => null;
    const [{document}, {collectPrototypes, domGeneration, installDirtyTracking}] = await Promise.all([
      import('widget-sandbox/sandbox/dom'),
      import('widget-sandbox/sandbox/capture')
    ]);
    const samples = [
      document, document.createElement('div'), document.createElement('input'), document.createElement('select'), document.createElement('option'),
      document.createElement('textarea'), document.createElement('canvas'), document.createElement('template'),
      document.createElementNS('http://www.w3.org/2000/svg', 'svg'), document.createTextNode(''), document.createComment(''),
      document.createDocumentFragment(), document.createAttribute('x')
    ];
    installDirtyTracking(collectPrototypes(samples), Object.getPrototypeOf(document.createElement('div').classList));

    const parent = document.createElement('div');
    document.body.append(parent);
    parent.append(document.createElement('p'), document.createElement('p'));
    const first = parent.firstElementChild;
    const remove = first.remove;
    let readAt = -1;
    Object.defineProperty(first, 'remove', {
      configurable: true,
      get() {
        if(first.parentNode) {
          remove.call(first);
          readAt = domGeneration();
        }
        return remove;
      }
    });
    parent.textContent = 'done';
    expect(parent.children).toHaveLength(0);
    expect(readAt).toBeGreaterThan(-1);
    expect(domGeneration()).toBeGreaterThan(readAt);
  });
});
