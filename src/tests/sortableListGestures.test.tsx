// @vitest-environment ./src/tests/domEnv.ts
import {createSignal, For} from 'solid-js';
import {render} from 'solid-js/web';
import {createSortableList} from '@helpers/solid/createSortableList';

const ROW = 40;
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const pointer = (type: string, clientY = 0) => Object.assign(
  new MouseEvent(type, {clientY, button: 0, bubbles: true, cancelable: true}),
  {pointerType: 'mouse'}
);

function mount() {
  const onReorder = vi.fn();
  let list!: ReturnType<typeof createSortableList<string>>;
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => {
    const [items, setItems] = createSignal(['a', 'b', 'c']);
    let container!: HTMLDivElement;
    list = createSortableList<string>({
      items,
      getId: (item) => item,
      onReorder: (next) => {
        onReorder(next);
        setItems(next);
      },
      container: () => container
    });
    return (
      <div ref={container}>
        <For each={items()}>{(item) => (
          <div ref={list.itemRef(item)} data-id={item} style={list.itemStyle(item)} {...list.dragHandleProps(item)} />
        )}</For>
      </div>
    );
  }, root);
  const rows = () => Array.from(root.querySelectorAll<HTMLElement>('[data-id]'));
  rows().forEach((row) => {
    row.getBoundingClientRect = () => {
      const top = rows().indexOf(row) * ROW;
      return {top, bottom: top + ROW, left: 0, right: 100, width: 100, height: ROW, x: 0, y: top} as DOMRect;
    };
  });
  onTestFinished(() => {
    dispose();
    root.remove();
  });
  return {list, onReorder, row: (id: string) => root.querySelector<HTMLElement>(`[data-id="${id}"]`)!};
}

test('a row dragged down is put where it is let go', async() => {
  const {onReorder, row} = mount();
  row('a').dispatchEvent(pointer('pointerdown', 10));
  await frame();
  window.dispatchEvent(pointer('pointermove', 10 + ROW * 2));
  await frame();
  window.dispatchEvent(pointer('pointerup', 10 + ROW * 2));
  expect(onReorder.mock.calls).toEqual([[['b', 'c', 'a']]]);
});

test('a tap shorter than a frame takes nothing up', async() => {
  const {list, onReorder, row} = mount();
  row('a').dispatchEvent(pointer('pointerdown', 10));
  window.dispatchEvent(pointer('pointerup', 10));
  await frame();
  expect(list.isDragging()).toBe(false);
  expect(onReorder).not.toHaveBeenCalled();
});

test('a press that moves nothing saves nothing', async() => {
  const {list, onReorder, row} = mount();
  row('b').dispatchEvent(pointer('pointerdown', 10 + ROW));
  await frame();
  expect(list.isDragging()).toBe(true);
  window.dispatchEvent(pointer('pointerup', 10 + ROW));
  expect(list.isDragging()).toBe(false);
  expect(onReorder).not.toHaveBeenCalled();
});

test('a drag the browser takes away leaves the order as it was', async() => {
  const {list, onReorder, row} = mount();
  row('a').dispatchEvent(pointer('pointerdown', 10));
  await frame();
  window.dispatchEvent(pointer('pointermove', 10 + ROW * 2));
  await frame();
  window.dispatchEvent(pointer('pointercancel'));
  expect(list.isDragging()).toBe(false);
  expect(onReorder).not.toHaveBeenCalled();
});
