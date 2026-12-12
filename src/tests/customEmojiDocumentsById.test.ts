import {describe, expect, it, vi} from 'vitest';
import {AppEmojiManager} from '@appManagers/appEmojiManager';
import pause from '@helpers/schedulers/pause';

const doc = (id: string) => ({_: 'document', id, attributes: [] as any[]});

function createEmojiManager(answer: (ids: string[]) => any[]) {
  const invokeApi = vi.fn((_method: string, params: {document_id: string[]}) => Promise.resolve(answer(params.document_id)));
  const manager = new AppEmojiManager();
  Object.assign(manager as any, {
    apiManager: {invokeApi},
    appDocsManager: {
      getDoc: (): any => undefined,
      saveDoc: (doc: any) => doc._ === 'documentEmpty' ? undefined : doc
    }
  });

  return {manager, invokeApi};
}

async function expectMissingAndFound(manager: AppEmojiManager) {
  const [missing, found] = await Promise.all([manager.getCustomEmojiDocument('404'), manager.getCustomEmojiDocument('2')]);
  expect(missing).toBeUndefined();
  expect(found.id).toBe('2');
}

describe('custom emoji asked for together', () => {
  it('each gets its own document, whatever order they come back in', async() => {
    const {manager} = createEmojiManager((ids) => ids.slice().reverse().map(doc));

    const [a, b] = await Promise.all([manager.getCustomEmojiDocument('1'), manager.getCustomEmojiDocument('2')]);

    expect(a.id).toBe('1');
    expect(b.id).toBe('2');
  });

  it('one the server leaves out gets nothing, once, and the others theirs', async() => {
    const {manager, invokeApi} = createEmojiManager((ids) => ids.filter((id) => id !== '404').map(doc));

    await expectMissingAndFound(manager);
    await pause(10);

    expect(invokeApi).toHaveBeenCalledTimes(1);
  });

  it('one the server answers with an empty document gets nothing', async() => {
    const {manager} = createEmojiManager((ids) => ids.map((id) => id === '404' ? {_: 'documentEmpty', id} : doc(id)));

    await expectMissingAndFound(manager);
  });
});
