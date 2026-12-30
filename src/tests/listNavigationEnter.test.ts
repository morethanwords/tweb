// @vitest-environment ./src/tests/domEnv.ts
import attachListNavigation from '@helpers/dom/attachListNavigation';

vi.mock('@helpers/fastSmoothScroll', () => ({default: vi.fn()}));

function press(init: KeyboardEventInit, plainEnterOnly = true) {
  const list = document.createElement('div');
  const item = document.createElement('div');
  list.append(item);
  document.body.append(list);
  const onSelect = vi.fn();
  const {detach} = attachListNavigation({list, type: 'y', onSelect, once: true, plainEnterOnly});
  const event = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true, ...init});
  document.body.dispatchEvent(event);
  detach();
  list.remove();
  return {onSelect, event, item};
}

test('Enter takes the highlighted suggestion', () => {
  const {onSelect, event, item} = press({});
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(item, false);
  expect(event.defaultPrevented).toBe(true);
});

test.each(['shiftKey', 'ctrlKey', 'altKey', 'metaKey'])('Enter with %s is left to the composer', (modifier) => {
  const {onSelect, event} = press({[modifier]: true});
  expect(onSelect).not.toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(false);
});

test('a list of another field takes Enter with a modifier too', () => {
  const {onSelect} = press({ctrlKey: true}, false);
  expect(onSelect).toHaveBeenCalledOnce();
});
