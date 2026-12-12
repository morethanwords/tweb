import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';

function click(target: Element) {
  const event = new MouseEvent('click', {bubbles: true, cancelable: true});
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

afterEach(() => {
  document.body.textContent = '';
});

test('cancels the click after the press', () => {
  const target = document.body.appendChild(document.createElement('a'));
  cancelClickOrNextIfNotClick(new MouseEvent('mousedown'));
  expect(click(target)).toBe(true);
  expect(click(target)).toBe(false);
});

test('leaves the click of the next press alone when its own never came', () => {
  const target = document.body.appendChild(document.createElement('button'));
  cancelClickOrNextIfNotClick(new MouseEvent('mousedown'));
  target.dispatchEvent(new Event('pointerdown', {bubbles: true}));
  expect(click(target)).toBe(false);
});

test('leaves the click of a key\'s press alone when its own never came', () => {
  const target = document.body.appendChild(document.createElement('button'));
  cancelClickOrNextIfNotClick(new MouseEvent('mousedown'));
  target.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, key: 'Enter'}));
  expect(click(target)).toBe(false);
});

test('cancels the middle button\'s press itself, which no click follows, and leaves the next click alone', () => {
  const target = document.body.appendChild(document.createElement('button'));
  const press = new MouseEvent('auxclick', {button: 1, cancelable: true});
  cancelClickOrNextIfNotClick(press);
  expect(press.defaultPrevented).toBe(true);
  expect(click(target)).toBe(false);
});
