// @vitest-environment ./src/tests/domEnv.ts
import {createRoot} from 'solid-js';
import {createSortableList} from '@helpers/solid/createSortableList';
import pause from '@helpers/schedulers/pause';

test('a row pressed and released before the next frame is not left following the pointer', async() => {
  const container = document.body.appendChild(document.createElement('div'));
  const onReorder = vi.fn();
  const {list, dispose} = createRoot((dispose) => ({
    dispose,
    list: createSortableList({container: () => container, items: () => ['a', 'b'], getId: (id) => id, onReorder})
  }));
  const press = () => list.dragHandleProps('a').onPointerDown(
    {button: 0, clientY: 0, pointerType: 'mouse', preventDefault: () => {}} as any
  );
  press();
  window.dispatchEvent(new Event('pointerup'));
  await pause(50);
  expect(list.isDragging()).toBe(false);

  press();
  await pause(50);
  expect(list.isDragging()).toBe(true);
  window.dispatchEvent(new Event('pointerup'));
  expect(list.isDragging()).toBe(false);
  expect(onReorder).not.toHaveBeenCalled();
  dispose();
});
