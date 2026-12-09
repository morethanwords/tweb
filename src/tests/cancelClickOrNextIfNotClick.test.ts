import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';

// A press that is no click (a touch screen's `mousedown`) has the click after it cancelled - and only that one: a press
// that ends in no click (a drag) leaves the next press's click alone.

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
  // the press was a drag: no click; the next one starts
  target.dispatchEvent(new Event('pointerdown', {bubbles: true}));
  expect(click(target)).toBe(false);
});

test('leaves the click of a key\'s press alone when its own never came', () => {
  const target = document.body.appendChild(document.createElement('button'));
  cancelClickOrNextIfNotClick(new MouseEvent('mousedown'));
  // the press was a drag; then a focused control is pressed with Enter
  target.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, key: 'Enter'}));
  expect(click(target)).toBe(false);
});

test('cancels the middle button\'s press itself, which no click follows, and leaves the next click alone', () => {
  const target = document.body.appendChild(document.createElement('button'));
  const press = new MouseEvent('auxclick', {button: 1, cancelable: true});
  cancelClickOrNextIfNotClick(press);
  expect(press.defaultPrevented).toBe(true);
  // * an assistive technology's click: no pointer or key went down for it in the page
  expect(click(target)).toBe(false);
});
