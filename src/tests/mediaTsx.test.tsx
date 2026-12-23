import {createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import {MediaTsx} from '@components/wrappers/mediaTsx';
import pause from '@helpers/schedulers/pause';
import classNames from '@helpers/string/classNames';

describe('MediaTsx', () => {
  test('draws the same document once, and another in place of it', async() => {
    const loader = vi.fn(async({container, item}: {container: HTMLElement, item: {id: string}}) => {
      const element = document.createElement('i');
      element.textContent = item.id;
      container.append(element);
      return element;
    });
    const [doc, setDoc] = createSignal<any>({_: 'document', id: '1'});
    const root = document.createElement('div');
    const Media = MediaTsx as any;
    const dispose = render(() => <Media itemKey="doc" doc={doc()} loader={loader} />, root);
    await pause(0);
    expect(loader).toHaveBeenCalledTimes(1);

    setDoc({_: 'document', id: '1'});
    await pause(0);
    expect(loader).toHaveBeenCalledTimes(1);

    setDoc({_: 'document', id: '2'});
    await pause(0);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(root.textContent).toBe('2');
    dispose();
  });
  test('takes the load it queued out of the queue as another item replaces it, and as it goes', async() => {
    const queued: HTMLElement[] = [];
    const lazyLoadQueue = {delete: vi.fn(({div}: {div: HTMLElement}) => queued.splice(queued.indexOf(div), 1))};
    const loader = vi.fn(async({container}: {container: HTMLElement}) => {
      queued.push(container);
      return container;
    });
    const [doc, setDoc] = createSignal<any>({_: 'document', id: '1'});
    const root = document.createElement('div');
    const Media = MediaTsx as any;
    const dispose = render(() => <Media itemKey="doc" doc={doc()} loader={loader} lazyLoadQueue={lazyLoadQueue} />, root);
    await pause(0);
    expect(queued).toHaveLength(1);
    setDoc({_: 'document', id: '2'});
    await pause(0);
    expect(queued).toHaveLength(1);
    dispose();
    expect(queued).toHaveLength(0);
  });

  test('keeps the classes the wrapper put on the container when the holder renders again', async() => {
    const loader = vi.fn(async({container}: {container: HTMLElement}) => {
      container.classList.add('media-container', 'media-container-fitted');
      return container;
    });
    const [doc, setDoc] = createSignal<any>({_: 'document', id: '1'});
    const [grouped, setGrouped] = createSignal(false);
    const root = document.createElement('div');
    const Media = MediaTsx as any;
    const dispose = render(() => (
      <Media
        itemKey="doc"
        doc={doc()}
        class={classNames(doc() && 'media', !grouped() && 'frame')}
        loader={loader}
      />
    ), root);
    await pause(0);
    const container = root.firstElementChild;
    expect([...container.classList]).toEqual(['media', 'frame', 'media-container', 'media-container-fitted']);

    setDoc({_: 'document', id: '1'});
    await pause(0);
    expect([...container.classList]).toEqual(['media', 'frame', 'media-container', 'media-container-fitted']);

    setGrouped(true);
    await pause(0);
    expect([...container.classList].sort()).toEqual(['media', 'media-container', 'media-container-fitted']);
    expect(loader).toHaveBeenCalledTimes(1);
    dispose();
  });
});
